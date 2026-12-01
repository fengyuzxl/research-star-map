using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("科研星图")]
[assembly: AssemblyProduct("科研星图")]
[assembly: AssemblyVersion("1.13.0.0")]
[assembly: AssemblyFileVersion("1.13.0.0")]
[assembly: AssemblyInformationalVersion("1.13.0")]

internal static class StarMap
{
    internal const string Title = "科研星图";

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern uint RegisterWindowMessage(string name);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr window, uint msg, IntPtr wParam, IntPtr lParam);

    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ResearchStarMap");
            if (args.Length == 2 && args[0] == "--data-dir") data = Path.GetFullPath(args[1]);
            string key;
            using (var hash = SHA256.Create())
            {
                string normalized = Path.GetFullPath(data).TrimEnd(Path.DirectorySeparatorChar).ToUpperInvariant();
                key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(normalized))).Replace("-", "");
            }
            uint activate = RegisterWindowMessage("ResearchStarMap.Show." + key);
            bool first;
            using (var guard = new Mutex(true, @"Local\ResearchStarMap." + key, out first))
            {
                if (!first)
                {
                    PostMessage(new IntPtr(0xffff), activate, IntPtr.Zero, IntPtr.Zero);
                    return;
                }
                try
                {
                    string assets = PrepareBundle(data);
                    AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
                    {
                        string name = new AssemblyName(e.Name).Name;
                        if (name == "Microsoft.Web.WebView2.Core" || name == "Microsoft.Web.WebView2.WinForms")
                            return Assembly.LoadFrom(Path.Combine(assets, name + ".dll"));
                        return null;
                    };
                    RunWindow(data, assets, activate);
                }
                finally { guard.ReleaseMutex(); }
            }
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static string PrepareBundle(string data)
    {
        var self = Assembly.GetExecutingAssembly();
        string versions = Path.Combine(data, "Versions");
        string destination = Path.Combine(versions, self.ManifestModule.ModuleVersionId.ToString("N"));
        if (Directory.Exists(destination)) return destination;
        Directory.CreateDirectory(versions);
        string staging = Path.Combine(versions, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var input = self.GetManifestResourceStream("StarMap.bundle"))
            using (var bundle = new ZipArchive(input, ZipArchiveMode.Read))
                bundle.ExtractToDirectory(staging);
            Directory.Move(staging, destination);
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
        return destination;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunWindow(string data, string bundle, uint activate)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(bundle);
        using (var window = new AtlasWindow(data, bundle, activate))
            Application.Run(window);
    }
}

internal sealed class AtlasWindow : Form
{
    private const string AtlasHost = "atlas.internal.invalid";
    private readonly string profile;
    private readonly string assets;
    private readonly uint activationMessage;
    private readonly WebView2 view = new WebView2();
    private readonly System.Windows.Forms.Timer closeTimer = new System.Windows.Forms.Timer { Interval = 15000 };
    private bool editorReady, closing, closeApproved;
    private string exportId, exportKind, exportTarget, exportTemp, exportMapName;
    private long exportSize;
    private bool exportOverwrite;
    private FileStream exportStream;
    private static readonly HashSet<string> DocumentTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        ".pdf", ".docx", ".xlsx", ".pptx", ".txt", ".md", ".csv", ".png", ".jpg", ".jpeg", ".webp"
    };

    public AtlasWindow(string data, string bundle, uint activate)
    {
        profile = Path.Combine(data, "Profile");
        assets = Path.Combine(bundle, "app");
        activationMessage = activate;
        Text = StarMap.Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(area.Width, 1480), Math.Min(area.Height, 940));
        MinimumSize = new Size(Math.Min(area.Width, 620), Math.Min(area.Height, 480));
        BackColor = Color.FromArgb(245, 239, 226);
        view.DefaultBackgroundColor = BackColor;
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        closeTimer.Tick += delegate { CloseAfterSave(false); };
    }

    protected override void WndProc(ref Message m)
    {
        if (activationMessage != 0 && m.Msg == activationMessage)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            return;
        }
        base.WndProc(ref m);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SetVirtualHostNameToFolderMapping(AtlasHost, assets, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs nav)
            {
                Uri uri;
                if (Uri.TryCreate(nav.Uri, UriKind.Absolute, out uri) && uri.Scheme == "https" && uri.Host == AtlasHost) return;
                nav.Cancel = true;
                if (nav.IsUserInitiated) OpenSource(nav.Uri);
            };
            core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs nav)
            {
                nav.Handled = true;
                if (nav.IsUserInitiated) OpenSource(nav.Uri);
            };
            core.WebMessageReceived += delegate(object sender, CoreWebView2WebMessageReceivedEventArgs msg)
            {
                Uri uri;
                if (!Uri.TryCreate(msg.Source, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.Host != AtlasHost) return;
                try
                {
                    var payload = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(msg.WebMessageAsJson);
                    object type, value;
                    if (payload == null || !payload.TryGetValue("type", out type)) return;
                    switch (type as string)
                    {
                        case "exportFile":
                            HandleExport(payload);
                            break;
                        case "openSource":
                            if (payload.TryGetValue("url", out value)) OpenSource(value as string);
                            break;
                        case "editorReady":
                            editorReady = true;
                            break;
                        case "closeReady":
                            if (closing) CloseAfterSave(payload.TryGetValue("ok", out value) && object.Equals(value, true));
                            break;
                    }
                }
                catch (ArgumentException) { }
                catch (InvalidOperationException) { }
            };
            core.Navigate("https://" + AtlasHost + "/index.html");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show(this, "需要 Microsoft Edge WebView2 Runtime 才能显示星图。请安装 Microsoft 官方 Evergreen x64 运行时后重新打开。", StarMap.Title);
            Close();
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, StarMap.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.Cancel || closeApproved || !editorReady || e.CloseReason != CloseReason.UserClosing) return;
        e.Cancel = true;
        if (closing) return;
        if (exportId != null)
        {
            if (MessageBox.Show(this, "文件仍在导出。要取消本次导出并退出吗？", StarMap.Title,
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            string interrupted = exportId;
            ClearExport();
            ExportReply(interrupted, "error", "导出已取消。");
        }
        closing = true;
        view.Enabled = false;
        closeTimer.Start();
        try { view.CoreWebView2.PostWebMessageAsJson("{\"type\":\"requestClose\"}"); }
        catch (Exception) { CloseAfterSave(false); }
    }

    private void CloseAfterSave(bool saved)
    {
        closeTimer.Stop();
        if (!closing) return;
        closing = false;
        if (!saved && MessageBox.Show(this, "尚未确认最新改动已保存。仍然退出吗？选择“否”可返回星图。", StarMap.Title,
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
        {
            view.Enabled = true;
            return;
        }
        closeApproved = true;
        BeginInvoke(new Action(Close));
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { ClearExport(); closeTimer.Dispose(); }
        base.Dispose(disposing);
    }

    private void ExportReply(string id, string status, string message)
    {
        var reply = new { type = "exportReply", id = id, status = status, message = message };
        view.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(reply));
    }

    private void ClearExport()
    {
        if (exportStream != null)
        {
            try { exportStream.Dispose(); }
            catch (IOException) { }
            exportStream = null;
        }
        if (exportTemp != null)
        {
            try { File.Delete(exportTemp); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        exportTemp = null;
        exportTarget = null;
        exportId = null;
    }

    private void HandleExport(Dictionary<string, object> packet)
    {
        object value;
        string id = packet.TryGetValue("id", out value) ? value as string : null;
        Guid parsed;
        if (!Guid.TryParseExact(id, "D", out parsed)) return;
        string action = packet.TryGetValue("action", out value) ? value as string : null;
        if (action == "choose")
        {
            if (exportId != null) { ExportReply(id, "error", "已有文件正在导出。"); return; }
            string kind = packet.TryGetValue("kind", out value) ? value as string : null;
            long size;
            if ((kind != "png" && kind != "backup" && kind != "report" && kind != "illustrated") || !packet.TryGetValue("size", out value)
                || !long.TryParse(Convert.ToString(value), out size) || size < 1)
            { ExportReply(id, "error", "导出格式或文件大小有误。"); return; }
            exportId = id;
            exportKind = kind;
            string mapName = packet.TryGetValue("mapName", out value) ? value as string : null;
            exportMapName = "";
            if (!String.IsNullOrWhiteSpace(mapName))
            {
                var label = new StringBuilder();
                char[] invalid = Path.GetInvalidFileNameChars();
                foreach (char c in mapName)
                {
                    if (label.Length >= 60) break;
                    label.Append(Array.IndexOf(invalid, c) >= 0 ? '_' : c);
                }
                if (label.Length > 0 && Char.IsHighSurrogate(label[label.Length-1])) label.Length--;
                exportMapName = label.ToString() + "-";
            }
            exportSize = size;
            // Show native modal dialogs after returning from the WebView callback.
            BeginInvoke(new Action(delegate { ChooseExport(id); }));
            return;
        }
        if (id != exportId) { if (action != "discard") ExportReply(id, "error", "导出已结束。"); return; }
        try
        {
            if (action == "discard") { ClearExport(); return; }
            if (exportStream == null) throw new IOException("请先选择导出位置。");
            if (action == "chunk")
            {
                string data = packet.TryGetValue("bytes", out value) ? value as string : null;
                if (String.IsNullOrEmpty(data) || data.Length > 262144) throw new IOException("文件分块无效。");
                byte[] part = Convert.FromBase64String(data);
                if (part.Length > exportSize - exportStream.Position) throw new IOException("导出的文件长度不符。");
                if (exportStream.Position == 0) CheckExportHeader(part);
                exportStream.Write(part, 0, part.Length);
                ExportReply(id, "ready", null);
            }
            else if (action == "finish")
            {
                if (exportStream.Position != exportSize) throw new IOException("导出的文件不完整。");
                exportStream.Flush(true);
                exportStream.Dispose();
                exportStream = null;
                if (exportOverwrite && File.Exists(exportTarget)) File.Replace(exportTemp, exportTarget, null, true);
                else File.Move(exportTemp, exportTarget);
                exportTemp = null;
                ClearExport();
                ExportReply(id, "saved", null);
            }
            else throw new IOException("无法识别导出操作。");
        }
        catch (Exception e) { ClearExport(); ExportReply(id, "error", "导出失败：" + e.Message); }
    }

    private void CheckExportHeader(byte[] bytes)
    {
        if (exportKind == "illustrated")
        {
            const string prefix = "<!doctype html>";
            if (bytes.Length >= prefix.Length && Encoding.ASCII.GetString(bytes, 0, prefix.Length) == prefix) return;
            throw new IOException("图文周报格式有误，请重新导出。");
        }
        if (exportKind == "report")
        {
            if (bytes.Length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) return;
            throw new IOException("周报编码有误，请重新导出。");
        }
        if (exportKind == "backup")
        {
            const string prefix = "{\"format\":\"research-star-map\",\"version\":";
            string header = Encoding.ASCII.GetString(bytes, 0, Math.Min(bytes.Length, prefix.Length + 2));
            if (header == prefix + "1," || header == prefix + "2," || header == prefix + "3,") return;
            throw new IOException("无法识别星图备份版本。");
        }
        byte[] marker = new byte[] { 137,80,78,71,13,10,26,10 };
        if (bytes.Length < marker.Length) throw new IOException("导出内容不完整。");
        for (int i = 0; i < marker.Length; i++)
            if (bytes[i] != marker[i]) throw new IOException("导出内容与文件类型不符。");
    }

    private void ChooseExport(string id)
    {
        if (exportId != id) return;
        try
        {
            bool png = exportKind == "png";
            bool illustrated = exportKind == "illustrated";
            bool report = exportKind == "report" || illustrated;
            string ext = illustrated ? "html" : report ? "md" : png ? "png" : "json";
            using (var picker = new SaveFileDialog())
            {
                picker.Title = report ? "保存工作周报" : png ? "导出星图 PNG" : "备份科研星图";
                picker.Filter = illustrated ? "图文周报 (*.html)|*.html" : report ? "Markdown 周报 (*.md)|*.md" : png ? "PNG 图片 (*.png)|*.png" : "科研星图备份 (*.json)|*.json";
                picker.DefaultExt = ext;
                picker.AddExtension = true;
                picker.OverwritePrompt = true;
                picker.RestoreDirectory = true;
                picker.FileName = report
                    ? "科研星图-" + (exportMapName.Length > 0 ? exportMapName.TrimEnd('-') : "工作周报") + "." + ext
                    : "科研星图-" + exportMapName + DateTime.Now.ToString("yyyyMMdd-HHmmss") + (png ? ".png" : ".starmap.json");
                if (picker.ShowDialog(this) != DialogResult.OK)
                { ClearExport(); ExportReply(id, "cancel", null); return; }
                exportTarget = Path.GetFullPath(picker.FileName);
                if (!String.Equals(Path.GetExtension(exportTarget), "." + ext, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("请使用 ." + ext + " 扩展名。");
            }
            exportOverwrite = File.Exists(exportTarget);
            string temp = Path.Combine(Path.GetDirectoryName(exportTarget), ".atlas-" + Guid.NewGuid().ToString("N") + ".tmp");
            exportStream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            exportTemp = temp;
            ExportReply(id, "ready", null);
        }
        catch (Exception e) { ClearExport(); ExportReply(id, "error", "无法保存文件：" + e.Message); }
    }

    private void OpenSource(string source)
    {
        Uri uri;
        if (!Uri.TryCreate(source, UriKind.Absolute, out uri)) return;
        try
        {
            string target;
            if (uri.IsFile && !uri.IsUnc && string.IsNullOrEmpty(uri.Host))
            {
                target = uri.LocalPath;
                if (target.Length < 3 || !char.IsLetter(target[0]) || target[1] != ':' || target[2] != '\\'
                    || target.IndexOf(':', 2) >= 0 || !DocumentTypes.Contains(Path.GetExtension(target)))
                    throw new InvalidOperationException("请选择本机文档、表格、PDF 或图片作为来源。");
                if (!File.Exists(target)) throw new FileNotFoundException("找不到来源文件：" + target);
            }
            else if ((uri.Scheme == "https" || uri.Scheme == "http") && uri.Host != AtlasHost)
                target = uri.AbsoluteUri;
            else throw new InvalidOperationException("此来源地址无法打开。");
            Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
        }
        catch (Exception e)
        {
            MessageBox.Show(this, e.Message, "打开来源", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
    }
}
