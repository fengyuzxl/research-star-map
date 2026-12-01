"use strict";

window.atlasJournalData = (() => {
  function checkDate(date) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000")) return false;
    const parsed = new Date(date + "T00:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date;
  }

  function validate(entry, hasNode) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("工作日志条目格式有误。");
    const { id, date, progress, evidence = "", next, nodeId } = entry;
    if (typeof id !== "string" || !id.trim()) throw new Error("工作日志编号缺失。");
    if (!checkDate(date)) throw new Error("请填写有效的日志日期。");
    if (typeof progress !== "string" || !progress.trim()) throw new Error("请至少写一句本次进展。");
    if (typeof evidence !== "string" || typeof next !== "string") throw new Error("补充说明和下一步必须为文字。");
    if (nodeId !== null && (typeof nodeId !== "string" || !hasNode(nodeId))) {
      throw new Error("日志关联的星点不存在，请重新选择。");
    }
    return { id, date, progress, evidence, next, nodeId };
  }

  function validateEntry(entry, nodes) {
    return validate(entry, id => nodes.some(node => node.id === id));
  }

  function validateList(journal, nodes) {
    if (!Array.isArray(journal)) throw new Error("工作日志列表格式有误。");
    const nodeIds = new Set(nodes.map(node => node.id));
    const ids = new Set();
    return journal.map(entry => {
      const record = validate(entry, id => nodeIds.has(id));
      if (ids.has(record.id)) throw new Error("备份含有重复的工作日志编号。");
      ids.add(record.id);
      return record;
    });
  }
  return Object.freeze({ validateEntry, validateList });
})();
