param(
    [string]$AppDir = (Join-Path $PSScriptRoot 'app'),
    [string]$OutputFile = (Join-Path $PSScriptRoot ((-join [char[]](0x79D1,0x7814,0x661F,0x56FE)) + '.exe'))
)
$ErrorActionPreference = 'Stop'
$AppDir = (Resolve-Path -LiteralPath $AppDir).Path
$OutputFile = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputFile)
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'index.html') -PathType Leaf)) { throw 'Missing app/index.html' }
$sdkVersion = '1.0.2903.40'
$sdkHash = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$cache = Join-Path $env:LOCALAPPDATA "ResearchStarMapBuild\$sdkVersion"
[IO.Directory]::CreateDirectory($cache) | Out-Null
$package = Join-Path $cache 'webview2.nupkg'
if (-not (Test-Path -LiteralPath $package) -or (Get-FileHash -LiteralPath $package).Hash -ne $sdkHash) {
    $source = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
    $download = Join-Path $cache (([Guid]::NewGuid().ToString('N')) + '.download')
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $download
        if ((Get-FileHash -LiteralPath $download).Hash -ne $sdkHash) { throw 'WebView2 SDK package failed SHA-256 verification.' }
        Copy-Item -LiteralPath $download -Destination $package -Force
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$temp = Join-Path $tempRoot ('research-starmap-build-' + [Guid]::NewGuid().ToString('N'))
$payload = Join-Path $temp 'bundle'
[IO.Directory]::CreateDirectory($payload) | Out-Null
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $pkg = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        foreach ($entry in @('lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
                'runtimes/win-x64/native/WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt')) {
            $file = $pkg.GetEntry($entry)
            [IO.Compression.ZipFileExtensions]::ExtractToFile($file, (Join-Path $payload $file.Name))
        }
    } finally { $pkg.Dispose() }
    Copy-Item -LiteralPath $AppDir -Destination (Join-Path $payload 'app') -Recurse
    $bundle = Join-Path $temp 'bundle.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $bundle)
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $src = Join-Path $PSScriptRoot 'windows'
    $built = Join-Path $temp 'StarMap.exe'
    $options = @('/nologo','/target:winexe','/optimize+','/platform:x64','/codepage:65001',"/out:$built",
        "/win32icon:$src\atlas.ico","/win32manifest:$src\app.manifest","/resource:$bundle,StarMap.bundle",
        '/reference:System.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll',
        '/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',
        "/reference:$payload\Microsoft.Web.WebView2.Core.dll","/reference:$payload\Microsoft.Web.WebView2.WinForms.dll",
        "$src\StarMap.cs")
    & $csc @options
    if ($LASTEXITCODE -ne 0) { throw "C# compile failed ($LASTEXITCODE)" }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($OutputFile)) | Out-Null
    Copy-Item -LiteralPath $built -Destination $OutputFile -Force
    Get-Item -LiteralPath $OutputFile | Select-Object FullName,Length
} finally {
    $actual = (Resolve-Path -LiteralPath $temp).Path
    if ([IO.Path]::GetDirectoryName($actual).TrimEnd('\') -eq $tempRoot.TrimEnd('\') -and
        [IO.Path]::GetFileName($actual) -match '^research-starmap-build-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $actual -Force -Recurse
    }
}
