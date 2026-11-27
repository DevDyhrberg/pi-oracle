import { createReadStream, realpathSync, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
export { SELECTION_VERSION, EVIDENCE_BUDGET, selectEvidence, resolveEvidenceRefs, expandEvidence } from "./retro-evidence-selection.mjs";

/** @param {string} text */
const sha = (text) => createHash("sha256").update(text).digest("hex");
const SECRET_KEY = /^(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)$/i;
const SECRET_FILE = /(?:^|[/\\])(?:\.env(?:\.[^/\\]*)?|[^/\\]*\.(?:pem|key)|id_(?:rsa|dsa|ecdsa|ed25519))$/i;
const SECRET_FILE_MENTION = /(?:^|[\s"'=;|&])(?:[^\s"']*[\\/])?(?:\.env(?:\.[\w.-]+)?|[^\s"'=\\/]+\.(?:pem|key)|id_(?:rsa|dsa|ecdsa|ed25519))(?=$|[\s"';|&])/i;
const RETRO_CUSTOM = /^(?:retro-(?:prompt|findings|report|review|plan|implementation)|retro)$/i;
const RETRO_START = /^(?:# Implement accepted retro items(?:\r?\n|$)|# Plan accepted retro tools(?:\r?\n|$))/;
const RETRO_REVIEW_START = "The user invoked `/retro`. Judge how the agent worked in the digest:";
const MAX_TEXT = 100_000;
const locatorFingerprints = new WeakMap();

/** @param {unknown} value */
const str = (value) => typeof value === "string" ? value : null;
/** @param {unknown} value @returns {value is Record<string, any>} */
const validObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
/** @param {string} sourceId @param {string} locator */
const hashRef = (sourceId, locator) => `ev_${sha(`${sourceId}\0${locator}`).slice(0, 24)}`;

/** @param {string} text */
function boundedText(text) {
  const marker = " [truncated]";
  return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT - marker.length)}${marker}`;
}
/** @param {string} text */
function redactText(text) {
  return text
    .replace(/-----BEGIN (?:OPENSSH |RSA |DSA |EC )?PRIVATE KEY-----[\s\S]*?-----END (?:OPENSSH |RSA |DSA |EC )?PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/(["']?(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:(?:bearer|basic)\s+)?[^\s,;}]+)/gi, (_match, prefix) => `${prefix}"[REDACTED]"`);
}
/** @param {string} text */
function mentionsSecretFile(text) { return SECRET_FILE.test(text) || SECRET_FILE_MENTION.test(text); }
/** @param {unknown} value @param {string} [key] @returns {any} */
function redact(value, key = "") {
  if (SECRET_KEY.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (validObject(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  if (typeof value === "string") return boundedText(redactText(value));
  return value;
}
/** @param {unknown} content @param {any} [entry] @param {number|null} [line] @param {any[]} [out] @param {string[]} [warnings] */
function contentText(content, entry, line, out, warnings) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    if (out && warnings) warnGap(out, warnings, entry, line ?? null, "Malformed or unavailable message content", `${entry?.id ?? `line-${line}`}#content`);
    return "";
  }
  const text = [];
  for (let i = 0; i < content.length; i++) {
    const block = content[i];
    if (validObject(block) && block.type === "text" && typeof block.text === "string") text.push(block.text);
    else if (validObject(block) && ["thinking", "image"].includes(block.type)) continue;
    else if (out && warnings) warnGap(out, warnings, entry, line ?? null, "Unknown or malformed content block", `${entry?.id ?? `line-${line}`}#content:${i}`);
  }
  return text.join("");
}
/** @param {any} entry @param {number|null} line @param {string} kind @param {string} locator @param {any} [fields] */
function eventDraft(entry, line, kind, locator, fields = {}) {
  const result = { entryId: str(entry?.id), line: line ?? null, timestamp: str(entry?.timestamp), kind, locator, toolCallId: null, parentToolCallId: null, toolName: null, isError: null, truncated: false, ...fields };
  if (typeof fields.text === "string") {
    const safeText = redactText(fields.text);
    result.contentHash = fields.contentHash ?? sha(safeText);
    result.redacted = result.redacted || safeText !== fields.text;
    result.truncated = result.truncated || safeText.length > MAX_TEXT;
    result.text = boundedText(safeText);
  }
  return result;
}
/** @param {any[]} out @param {string[]} warnings @param {any} entry @param {number|null} line @param {string} message @param {string} [locator] */
function warnGap(out, warnings, entry, line, message, locator = "gap") {
  warnings.push(`${message} at ${entry?.id ?? `line ${line ?? "unknown"}`}`);
  out.push(eventDraft(entry, line, "gap", `${entry?.id ?? `line-${line}`}#${locator}`, { text: message, truncated: true }));
}

/** @param {any} message @param {any} entry @param {number|null} line @param {any[]} out @param {string[]} warnings */
function instructionEvents(message, entry, line, out, warnings) {
  const locator = entry?.id ?? `line-${line}`;
  let found = false;
  const content = contentText(message.content, entry, line, out, warnings);
  if (content) {
    out.push(eventDraft(entry, line, "instruction", `${locator}#instruction-content`, { text: content }));
    found = true;
  }
  if (validObject(message.sections)) for (const [section, value] of Object.entries(message.sections)) {
    if (typeof value === "string") {
      out.push(eventDraft(entry, line, "instruction", `${locator}#section:${section}`, { text: value, section }));
      found = true;
    } else if (value === null) out.push(eventDraft(entry, line, "instruction", `${locator}#section:${section}`, { text: `Historical instruction section ${section} removed`, truncated: true }));
    else warnGap(out, warnings, entry, line, `Malformed instruction section ${section}`, `${locator}#invalid-section:${section}`);
  }
  if (!found) out.push(eventDraft(entry, line, "instruction", `${locator}#instruction-unavailable`, { text: "Historical instruction provenance unavailable", truncated: true }));
}

/** @param {any} message @param {any} entry @param {number|null} line @param {any[]} out @param {string[]} warnings */
function normalizeMessage(message, entry, line, out, warnings) {
  if (!validObject(message) || typeof message.role !== "string") {
    warnGap(out, warnings, entry, line, "Malformed message");
    return;
  }
  const role = message.role;
  if (role === "system") { instructionEvents(message, entry, line, out, warnings); return; }
  if (role === "toolResult") {
    const callId = str(message.toolCallId);
    const nested = message.nestedCalls;
    const rawText = contentText(message.content, entry, line, out, warnings);
    const safeText = redactText(rawText);
    const resultEvent = eventDraft(entry, line, "tool-result", `${entry?.id ?? `line-${line}`}#result:${callId ?? "missing-id"}`, {
      toolCallId: callId, toolName: str(message.toolName), text: safeText,
      redacted: safeText !== rawText, isError: typeof message.isError === "boolean" ? message.isError : null,
      truncated: rawText.length > MAX_TEXT || message.details?.truncation?.truncated === true || (validObject(nested) && nested.complete === false),
    });
    out.push(resultEvent);
    if (nested !== undefined && (!validObject(nested) || !Array.isArray(nested.calls))) {
      warnGap(out, warnings, entry, line, "Malformed nested-call metadata", `${entry?.id}#nested-invalid`);
      return;
    }
    if (validObject(nested)) {
      if (nested.complete !== true && nested.complete !== false) warnGap(out, warnings, entry, line, "Nested-call completeness unavailable", `${entry?.id}#nested-completeness`);
      for (let i = 0; i < nested.calls.length; i++) {
        const item = nested.calls[i];
        if (!validObject(item) || typeof item.id !== "string" || typeof item.name !== "string") {
          warnGap(out, warnings, entry, line, "Malformed nested-call record", `${entry?.id}#nested:${i}`);
          continue;
        }
        const validStatus = ["ok", "error", "unfinished"].includes(item.status);
        if (!validStatus) warnGap(out, warnings, entry, line, "Unknown nested-call status", `${entry?.id}#nested-status:${i}`);
        const unfinished = item.status === "unfinished" || nested.complete === false || !validStatus;
        const rawNestedArgs = validObject(item.arguments) ? item.arguments : null;
        const nestedSecretFileAccess = [rawNestedArgs?.path, rawNestedArgs?.file, rawNestedArgs?.command].some((value) => typeof value === "string" && mentionsSecretFile(value));
        if (nestedSecretFileAccess) resultEvent.secretFileAccess = true;
        const nestedArgsHashInput = rawNestedArgs === null ? "" : JSON.stringify(rawNestedArgs, (key, value) => SECRET_KEY.test(key) ? "[REDACTED]" : typeof value === "string" ? redactText(value) : value);
        const nestedArgsTruncated = nestedArgsHashInput.length > MAX_TEXT;
        const nestedArgs = rawNestedArgs === null || nestedArgsTruncated ? undefined : redact(rawNestedArgs);
        const nestedError = typeof item.error === "string" ? (nestedSecretFileAccess ? "[REDACTED SECRET FILE CONTENT]" : redactText(item.error)) : undefined;
        out.push(eventDraft(entry, line, "nested-call", `${entry?.id ?? `line-${line}`}#nested:${i}:${item.id}`, {
          toolCallId: item.id, parentToolCallId: callId, toolName: item.name,
          arguments: nestedArgs,
          argumentsBytes: Number.isFinite(item.argumentsBytes) ? item.argumentsBytes : undefined,
          argumentsUnavailable: rawNestedArgs === null || nestedArgsTruncated,
          durationMs: Number.isFinite(item.durationMs) ? item.durationMs : undefined,
          error: typeof nestedError === "string" ? boundedText(nestedError) : undefined,
          contentHash: sha(JSON.stringify([nestedArgsHashInput, nestedError ?? null])),
          redacted: JSON.stringify(nestedArgs ?? {}).includes("[REDACTED]") || (typeof item.error === "string" && nestedError !== item.error),
          isError: item.status === "error" ? true : item.status === "ok" ? false : null,
          truncated: true, unavailable: true, outputUnavailable: true,
        }));
      }
      if (nested.complete === false) warnGap(out, warnings, entry, line, "Nested-call output may be unavailable", `${entry?.id}#nested-output-gap`);
    }
    return;
  }
  if (role === "bashExecution") {
    if (typeof message.command !== "string" || typeof message.output !== "string") {
      warnGap(out, warnings, entry, line, "Malformed direct-shell execution");
      return;
    }
    const secretFile = mentionsSecretFile(message.command);
    const rawText = `${message.command}\n${message.output}`;
    const safeText = `${redactText(message.command)}\n${secretFile ? "[REDACTED SECRET FILE CONTENT]" : redactText(message.output)}`;
    out.push(eventDraft(entry, line, "tool-result", `${entry?.id ?? `line-${line}`}#bashExecution`, {
      text: safeText,
      redacted: safeText !== rawText,
      isError: typeof message.exitCode === "number" ? message.exitCode !== 0 : null,
      truncated: message.truncated === true, excludeFromContext: message.excludeFromContext === true,
      cancelled: message.cancelled === true,
    }));
    return;
  }
  if (role === "user") {
    if (message.content === undefined) { warnGap(out, warnings, entry, line, "Malformed user message"); return; }
    out.push(eventDraft(entry, line, "user", `${entry?.id ?? `line-${line}`}#user`, { text: contentText(message.content, entry, line, out, warnings) }));
    return;
  }
  if (role !== "assistant") { warnGap(out, warnings, entry, line, `Unknown message role ${role}`); return; }
  if (!Array.isArray(message.content)) {
    if (typeof message.content === "string" && message.content) out.push(eventDraft(entry, line, "assistant", `${entry?.id ?? `line-${line}`}#assistant`, { text: message.content }));
    else warnGap(out, warnings, entry, line, "Malformed assistant content");
    return;
  }
  for (let index = 0; index < message.content.length; index++) {
    const block = message.content[index];
    if (!validObject(block) || typeof block.type !== "string") { warnGap(out, warnings, entry, line, "Malformed assistant block", `${entry?.id}#block:${index}`); continue; }
    if (block.type === "text") {
      if (typeof block.text !== "string") warnGap(out, warnings, entry, line, "Malformed text block", `${entry?.id}#block:${index}`);
      else out.push(eventDraft(entry, line, "assistant", `${entry?.id ?? `line-${line}`}#block:${index}`, { blockIndex: index, text: block.text }));
    } else if (block.type === "toolCall") {
      if (typeof block.id !== "string" || typeof block.name !== "string") { warnGap(out, warnings, entry, line, "Malformed tool-call block", `${entry?.id}#block:${index}`); continue; }
      const argsValid = validObject(block.arguments);
      if (!argsValid) warnGap(out, warnings, entry, line, "Malformed tool-call arguments", `${entry?.id}#block:${index}:arguments`);
      const rawArgs = argsValid ? block.arguments : {};
      for (const field of ["path", "file", "command"]) if (Object.hasOwn(rawArgs, field) && typeof rawArgs[field] !== "string") warnGap(out, warnings, entry, line, `Malformed ${field} argument; path or command interpretation unavailable`, `${entry?.id}#block:${index}:${field}`);
      const canonicalArgs = JSON.stringify(rawArgs, (key, value) => SECRET_KEY.test(key) ? "[REDACTED]" : typeof value === "string" ? redactText(value) : value);
      const args = canonicalArgs.length <= MAX_TEXT ? redact(rawArgs) : undefined;
      const draft = eventDraft(entry, line, "tool-call", `${entry?.id ?? `line-${line}`}#block:${index}`, {
        blockIndex: index, toolCallId: block.id, toolName: block.name, arguments: args,
        argumentsUnavailable: !argsValid, redacted: canonicalArgs.includes("[REDACTED]"), truncated: canonicalArgs.length > MAX_TEXT,
        contentHash: sha(canonicalArgs), secretFileAccess: [rawArgs.path, rawArgs.file, rawArgs.command].some((value) => typeof value === "string" && mentionsSecretFile(value)) || /-----BEGIN (?:OPENSSH |RSA |DSA |EC )?PRIVATE KEY-----/.test(JSON.stringify(redact(rawArgs))),
      });
      out.push(draft);
    } else if (block.type !== "thinking" && block.type !== "image") warnGap(out, warnings, entry, line, `Unknown assistant block type ${block.type}`, `${entry?.id}#block:${index}`);
  }
}

/** @param {any} entry @param {number|null} line @param {string[]} warnings */
function normalizedEntry(entry, line, warnings) {
  /** @type {any[]} */
  const events = [];
  if (!validObject(entry) || typeof entry.type !== "string") {
    warnGap(events, warnings, null, line, "Malformed session entry");
    return { id: null, parentId: null, type: "invalid", invalidId: false, unattributed: true, events };
  }
  const id = typeof entry.id === "string" && entry.id.length > 0 ? entry.id : null;
  const invalidId = entry.id !== undefined && id === null;
  const parentIsValid = entry.parentId === null || (typeof entry.parentId === "string" && entry.parentId.length > 0);
  const parentId = entry.parentId;
  const hasParentId = Object.hasOwn(entry, "parentId");
  const meta = { id, parentId, parentIsValid, hasParentId, ancestryBroken: !parentIsValid, type: entry.type, timestamp: str(entry.timestamp), line, role: entry.type === "message" ? str(entry.message?.role) : null, customType: entry.type === "custom_message" || entry.type === "custom" ? str(entry.customType) : null };
  if (hasParentId && !parentIsValid) warnGap(events, warnings, meta, line, "Malformed parentId", `${id ?? `line-${line}`}#parent`);
  if (entry.type === "message") normalizeMessage(entry.message, meta, line, events, warnings);
  else if (entry.type === "custom_message") {
    if (typeof entry.customType !== "string") warnGap(events, warnings, meta, line, "Malformed custom-message type");
    else events.push(eventDraft(meta, line, "user", `${id ?? `line-${line}`}#custom-message`, { text: contentText(entry.content, meta, line, events, warnings), customType: entry.customType }));
  } else if (entry.type === "context_edit") {
    const locator = `${id ?? `line-${line}`}#context-edit`;
    const targetId = str(entry.targetId);
    const rawContent = validObject(entry.replacement) && Object.hasOwn(entry.replacement, "content") ? entry.replacement.content : null;
    const validContent = typeof rawContent === "string" || (Array.isArray(rawContent) && rawContent.every((block) => validObject(block) && ((block.type === "text" && typeof block.text === "string") || (block.type === "thinking" && typeof block.thinking === "string") || (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") || (block.type === "toolCall" && typeof block.id === "string" && typeof block.name === "string" && validObject(block.arguments)))));
    if (typeof targetId !== "string" || !targetId || !(entry.replacement === null || (validObject(entry.replacement) && validContent))) {
      warnGap(events, warnings, meta, line, "Invalid context edit", locator);
      return { ...meta, type: "context_edit", invalidContextEdit: true, events };
    }
    const rawReplacementText = entry.replacement === null ? null : contentText(rawContent, meta, line, events, warnings);
    const replacementText = rawReplacementText === null ? null : redactText(rawReplacementText);
    const replacement = replacementText === null ? null : { content: boundedText(replacementText), contentHash: sha(replacementText), truncated: replacementText.length > MAX_TEXT, redacted: replacementText !== rawReplacementText };
    events.push(eventDraft(meta, line, "gap", locator, { targetId, replacement }));
  } else if (entry.type === "compaction") {
    events.push(eventDraft(meta, line, "gap", `${id ?? `line-${line}`}#compaction`, { text: typeof entry.summary === "string" ? entry.summary : "Compaction summary unavailable", truncated: true }));
    if (validObject(entry.systemMessage)) instructionEvents(entry.systemMessage, meta, line, events, warnings);
    else events.push(eventDraft(meta, line, "instruction", `${id ?? `line-${line}`}#compaction-instruction-unavailable`, { text: "Compaction checkpoint instruction provenance unavailable", truncated: true }));
  } else if (entry.type === "branch_summary") events.push(eventDraft(meta, line, "gap", `${id ?? `line-${line}`}#branch-summary`, { text: typeof entry.summary === "string" ? entry.summary : "Branch summary unavailable", truncated: true }));
  else if (!["session", "model_change", "thinking_level_change", "usage", "label", "session_info", "custom"].includes(entry.type)) warnGap(events, warnings, meta, line, `Unknown entry type ${entry.type}`);
  return { ...meta, invalidId, events };
}

/** @param {any[]} records @param {any} [options] */
function processRecords(records, { header = null, path = null, cwd = null, leafId = null, sessionId = null, warnings = [], capturedAt = new Date().toISOString(), byteCutoff = null } = {}) {
  const legacy = records.every((record) => !record.id && !record.invalidId);
  const seenIds = new Set();
  for (const [recordIndex, record] of records.entries()) if (record.id) {
    if (seenIds.has(record.id)) {
      warnings.push(`Duplicate tree entry ID ${record.id}`);
      record.id = null;
      record.invalidId = true;
      record.duplicateId = true;
      record.type = "invalid";
      record.events = [eventDraft(record, record.line, "gap", `line-${record.line ?? "unknown"}#duplicate-id:${recordIndex}`, { text: "Duplicate tree entry ID; ancestry cannot be established", truncated: true })];
    } else seenIds.add(record.id);
  }
  if (!legacy) for (const record of records) {
    if (!record.id && record.type !== "invalid") {
      warnings.push(`Tree entry missing ID at line ${record.line ?? "unknown"}`);
      record.type = "invalid";
      record.events = [eventDraft(record, record.line, "gap", `line-${record.line ?? "unknown"}#missing-id`, { text: "Tree entry missing ID; ancestry cannot be established", truncated: true })];
    } else if (record.id && !record.hasParentId) {
      warnings.push(`Tree entry missing parentId at ${record.id}`);
      record.ancestryBroken = true;
      record.events.push(eventDraft(record, record.line, "gap", `${record.id}#missing-parent`, { text: "Tree entry missing parentId; ancestry is incomplete", truncated: true }));
    }
  }
  for (const [recordIndex, record] of records.entries()) if (!record.id) {
    for (const event of record.events) event.locator = `${event.locator}#record:${recordIndex}`;
  }
  const byId = new Map(records.filter((r) => r.id).map((r) => [r.id, r]));
  const actualLeaf = leafId ?? records.filter((r) => r.type !== "session" && r.id).at(-1)?.id ?? null;
  let ordered;
  if (legacy) {
    warnings.push("Legacy/headerless linear fallback used; branch identity unavailable");
    ordered = records.filter((r) => r.type !== "session");
  } else {
    ordered = [];
    const seen = new Set(); let cursor = actualLeaf;
    while (cursor !== null && cursor !== undefined) {
      if (seen.has(cursor)) { warnings.push(`Cyclic parent chain at ${cursor}`); break; }
      seen.add(cursor);
      const record = byId.get(cursor);
      if (!record) { warnings.push(`Orphan parent ${cursor}`); break; }
      ordered.push(record);
      if (record.ancestryBroken) break;
      cursor = record.parentId;
    }
    ordered.reverse();
  }
  const relevant = [];
  let retroMode = false;
  for (const record of ordered) {
    if ((record.type === "custom_message" || record.type === "custom") && typeof record.customType === "string" && RETRO_CUSTOM.test(record.customType)) { retroMode = true; continue; }
    const first = record.events.find(/** @param {any} event */ (event) => event.kind === "user");
    const userText = first?.text ?? "";
    if (first && (record.type === "message" && record.role === "user") && (userText.startsWith(RETRO_REVIEW_START) || RETRO_START.test(userText.trimStart()) || userText.trimStart().startsWith("```retro-candidates"))) { retroMode = true; continue; }
    if (first && record.type === "message" && record.role === "user") retroMode = false;
    if (retroMode) continue;
    relevant.push(record);
  }
  if (!legacy) relevant.push(...records.filter((record) => !record.id && record.type === "invalid" && (record.unattributed || record.duplicateId || (typeof record.parentId === "string" && ordered.some((ancestor) => ancestor.id === record.parentId)))));
  const pendingCalls = new Map(), callResults = new Map(), secretResults = new WeakSet();
  /** @type {any[]} */
  const callEvents = [];
  for (const record of relevant) for (const event of record.events) {
    if (event.kind === "tool-result" && event.secretFileAccess) secretResults.add(event);
    if (event.kind === "tool-call" && event.toolCallId) {
      let state = pendingCalls.get(event.toolCallId);
      if (!state) {
        state = { calls: [], results: 0, ambiguous: false };
        pendingCalls.set(event.toolCallId, state);
      }
      state.calls.push(event);
      callEvents.push(event);
      if (state.ambiguous || state.calls.length > 1) {
        state.ambiguous = true;
        for (const call of state.calls) {
          call.correlationStatus = "ambiguous";
          call.correlationAmbiguous = true;
        }
      }
    } else if (event.kind === "tool-result" && event.toolCallId) {
      const state = pendingCalls.get(event.toolCallId);
      if (state?.ambiguous) {
        event.correlationStatus = "ambiguous";
        event.correlationAmbiguous = true;
        if (state.calls.some(/** @param {any} call */ (call) => call.secretFileAccess)) secretResults.add(event);
        const gapLocator = `${event.locator}#ambiguous-call-id`;
        record.events.push(eventDraft(record, record.line, "gap", gapLocator, { toolCallId: event.toolCallId, text: "Tool-call ID reused before a result; correlation is ambiguous", correlationAmbiguous: true, truncated: true }));
        state.results++;
      } else if (state?.calls.length === 1) {
        const call = state.calls[0];
        callResults.set(call, event);
        if (call.secretFileAccess) secretResults.add(event);
        event.correlationStatus = "matched";
        pendingCalls.delete(event.toolCallId);
      } else event.correlationStatus = "unmatched";
    }
  }
  for (const record of relevant) for (const event of record.events) if (event.kind === "tool-result" && secretResults.has(event)) {
    event.text = "[REDACTED SECRET FILE CONTENT]";
    event.contentHash = sha(event.text);
    event.redacted = true;
  }
  const edits = new Map();
  const branchPositions = new Map(ordered.map((record, index) => [record.id, index]));
  for (const [index, record] of ordered.entries()) for (const event of record.events) if (record.type === "context_edit" && !record.invalidContextEdit && event.targetId) {
    const targetIndex = branchPositions.get(event.targetId);
    const target = targetIndex === undefined ? null : ordered[targetIndex];
    const editable = target && (target.type === "custom_message" || (target.type === "message" && ["user", "assistant", "toolResult"].includes(target.role)));
    if (targetIndex === undefined || !editable || targetIndex >= index) {
      record.invalidContextEdit = true;
      const warning = `Invalid context edit target ${event.targetId} at ${record.id ?? `line ${record.line ?? "unknown"}`}`;
      warnings.push(warning);
      record.events = [eventDraft(record, record.line, "gap", event.locator, { text: warning, truncated: true })];
    } else edits.set(event.targetId, event.replacement);
  }
  const drafts = [];
  for (const record of relevant) {
    if (record.type === "context_edit") {
      if (record.invalidContextEdit) drafts.push(...record.events);
      else for (const edit of record.events) drafts.push(eventDraft(record, record.line, "gap", edit.locator, { targetId: edit.targetId, text: "Context edit applied; suppressed content is not included", truncated: true }));
      continue;
    }
    if (record.id && edits.has(record.id)) {
      const replacement = edits.get(record.id);
      const locator = `${record.id}#context-edit-result`;
      drafts.push(eventDraft(record, record.line, "gap", locator, { targetId: record.id, text: replacement === null ? "Entry omitted from model context by a later edit" : "Entry content replaced in model context; original content suppressed", truncated: true }));
      for (const original of record.events) {
        const retainedKind = ["tool-call", "tool-result"].includes(original.kind) ? original.kind : "gap";
        drafts.push(eventDraft(record, record.line, retainedKind, `${locator}#suppressed:${original.locator}`, {
          toolCallId: original.toolCallId, toolName: original.toolName, isError: original.isError,
          blockIndex: original.blockIndex, correlationStatus: original.correlationStatus, correlationAmbiguous: original.correlationAmbiguous, suppressed: true, truncated: true,
          text: retainedKind === "gap" ? "Original content suppressed by context edit" : undefined,
        }));
      }
      if (replacement !== null) {
        const originalResult = record.events.find(/** @param {any} event */ (event) => event.kind === "tool-result");
        const callId = originalResult?.toolCallId ?? null;
        const secretFileReplacement = originalResult !== undefined && secretResults.has(originalResult);
        const kind = record.role === "assistant" ? "assistant" : record.role === "toolResult" ? "tool-result" : "user";
        const replacementText = secretFileReplacement ? "[REDACTED SECRET FILE CONTENT]" : replacement.content;
        drafts.push(eventDraft(record, record.line, kind, `${locator}#replacement`, {
          text: replacementText, contentHash: secretFileReplacement ? sha(replacementText) : replacement.contentHash,
          truncated: replacement.truncated, redacted: replacement.redacted || secretFileReplacement,
          contextReplacement: true, toolCallId: kind === "tool-result" ? callId : null,
          toolName: kind === "tool-result" ? originalResult?.toolName ?? null : null,
          isError: kind === "tool-result" ? originalResult?.isError ?? null : null,
          correlationStatus: kind === "tool-result" ? originalResult?.correlationStatus : undefined,
          correlationAmbiguous: kind === "tool-result" ? originalResult?.correlationAmbiguous : undefined,
        }));
      }
      continue;
    }
    drafts.push(...record.events);
  }
  for (const call of callEvents) if (!callResults.has(call) && !call.correlationAmbiguous) drafts.push(eventDraft({ id: call.entryId, timestamp: call.timestamp }, call.line, "gap", `${call.locator}#missing-result`, { toolCallId: call.toolCallId, toolName: call.toolName, text: "Tool result not present in captured branch", truncated: true }));
  for (const [callId, state] of pendingCalls) if (state.ambiguous) {
    for (const call of state.calls.slice(state.results)) drafts.push(eventDraft({ id: call.entryId, timestamp: call.timestamp }, call.line, "gap", `${call.locator}#ambiguous-missing-result`, { toolCallId: callId, toolName: call.toolName, text: "Ambiguous tool-call group has an unresolved result", correlationAmbiguous: true, truncated: true }));
  }
  const identityPayload = drafts.map(({ locator, ...event }) => ({ ...event, line: event.entryId ? null : event.line }));
  const branchIdentity = relevant.map((record) => [record.id, record.parentId, record.timestamp, record.type]);
  const syntheticBasis = JSON.stringify({ branchIdentity, identityPayload });
  const sourceIdentity = str(header?.id) ?? sessionId ?? `${legacy ? "legacy" : "headerless"}:${sha(path ?? syntheticBasis).slice(0, 24)}`;
  const familyId = sourceIdentity;
  if (legacy || !str(header?.id)) warnings.push("Original fork family is unverifiable for this legacy/headerless source");
  if (str(header?.parentSession)) warnings.push("Fork family unverifiable from immediate parent path; using this sessionId");
  const selectedCompleteness = relevant.filter((record) => record.ancestryBroken || record.invalidId).map((record) => `${record.id ?? `line-${record.line}`} ${record.parentIsValid ? record.parentId ?? "" : JSON.stringify(record.parentId)} ${record.type}`).sort();
  const fingerprint = sha(JSON.stringify({ version: 2, sessionId: sourceIdentity, cwd: cwd ?? str(header?.cwd), branchIdentity, completeness: selectedCompleteness, identityPayload }));
  const locatorFingerprint = sha(JSON.stringify(drafts.map(({ locator, line, blockIndex }) => [locator, line, blockIndex ?? null])));
  const sourceId = `src_${sha(`${sourceIdentity}\0${fingerprint}`).slice(0, 24)}`;
  const events = drafts.map((draft) => {
    const { locator, contentHash, secretFileAccess, ...fields } = draft;
    return { ref: hashRef(sourceId, locator), ...fields };
  });
  if (!drafts.some((event) => event.kind === "instruction")) warnings.push("Historical instruction context unavailable; current guidance is not historical evidence");
  const selectedLine = actualLeaf ? byId.get(actualLeaf)?.line ?? null : null;
  const includedLines = drafts.map((event) => event.line).filter((line) => typeof line === "number");
  const captureLine = includedLines.reduce((max, line) => Math.max(max, line), selectedLine ?? 0) || null;
  const snapshot = { sourceId, sessionId: sourceIdentity, familyId, path, cwd: cwd ?? str(header?.cwd), leafId: actualLeaf, cutoff: { entryId: actualLeaf, line: captureLine, byteLength: byteCutoff, capturedAt }, fingerprint, warnings: [...new Set(warnings)] };
  locatorFingerprints.set(snapshot, locatorFingerprint);
  return { snapshot, events };
}

/** Extracts the captured branch as immutable evidence. Caller must pass the branch leaf captured with it. */
/** @param {any[]} branch @param {any} [options] */
export function extractCurrentBranch(branch, { leafId = branch?.at(-1)?.id ?? null, sessionId = null, path = null, cwd = null } = {}) {
  /** @type {string[]} */
  const warnings = [];
  const entries = Array.isArray(branch) ? branch : [];
  const header = entries.find((entry) => entry?.type === "session") ?? null;
  const records = entries.filter((entry) => entry?.type !== "session").map((entry) => normalizedEntry(entry, null, warnings));
  return processRecords(records, { leafId, sessionId, path, cwd, header, warnings });
}

/** Reads JSONL without retaining raw entries; only ancestry metadata and normalized evidence are kept. */
/** @param {string} filePath @param {{cutoffBytes?:number}} [options] */
export async function extractJsonl(filePath, { cutoffBytes } = {}) {
  const canonicalPath = realpathSync(filePath), fileSize = statSync(canonicalPath).size, byteCutoff = cutoffBytes ?? fileSize, capturedAt = new Date().toISOString();
  if (!Number.isSafeInteger(byteCutoff) || byteCutoff < 0 || byteCutoff > fileSize) throw new Error("Invalid source cutoff");
  /** @type {string[]} */
  const warnings = [];
  /** @type {any[]} */
  const records = [];
  if (byteCutoff === 0) return processRecords(records, { path: canonicalPath, warnings, capturedAt, byteCutoff });
  const rl = createInterface({ input: createReadStream(canonicalPath, { encoding: "utf8", start: 0, end: byteCutoff - 1 }), crlfDelay: Infinity });
  let line = 0, header = null;
  for await (const raw of rl) {
    line++;
    if (!raw.trim()) continue;
    let value;
    try { value = JSON.parse(raw); } catch {
      warnings.push(`Malformed JSON at physical line ${line}; branch attribution unavailable`);
      records.push({ id: null, parentId: null, type: "invalid", unattributed: true, timestamp: null, line, events: [eventDraft(null, line, "gap", `line-${line}#malformed-json`, { text: "Malformed JSON; branch attribution unavailable", truncated: true })] });
      continue;
    }
    if (!validObject(value)) { records.push(normalizedEntry(value, line, warnings)); continue; }
    if (value.type === "session" && !header) { header = { id: str(value.id), cwd: str(value.cwd), parentSession: str(value.parentSession) }; continue; }
    records.push(normalizedEntry(value, line, warnings));
  }
  return processRecords(records, { header, path: canonicalPath, warnings, capturedAt, byteCutoff });
}

/** Verify a disk snapshot's frozen byte prefix and evidence fingerprint; appends beyond it are ignored. */
/** @param {any} snapshot */
export async function verifyJsonlSnapshot(snapshot) {
  if (!snapshot?.path || !Number.isSafeInteger(snapshot.cutoff?.byteLength)) throw new Error("Snapshot has no verifiable disk cutoff");
  if (!locatorFingerprints.has(snapshot)) throw new Error("Frozen physical locator proof is unavailable; create a fresh capture");
  let current;
  try { current = await extractJsonl(snapshot.path, { cutoffBytes: snapshot.cutoff.byteLength }); }
  catch (error) { throw new Error(`Source unavailable or truncated; create a fresh snapshot: ${String(error)}`); }
  if (current.snapshot.fingerprint !== snapshot.fingerprint || current.snapshot.sourceId !== snapshot.sourceId || current.snapshot.cutoff.line !== snapshot.cutoff.line || (locatorFingerprints.has(snapshot) && locatorFingerprints.get(current.snapshot) !== locatorFingerprints.get(snapshot))) throw new Error("Source or physical evidence locators changed before frozen cutoff; create a fresh snapshot");
  return current;
}
