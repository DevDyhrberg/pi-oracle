export const SELECTION_VERSION = "3";
/** Conservative UTF-8 byte ceiling for serialized event arrays; bytes are not model tokens. */
export const EVIDENCE_BUDGET = 12_000;
export const MANIFEST_BUDGET = 4_000;
const sourceWarningsByBundle = new WeakMap();
/** @param {any} value */
const size = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
/** @param {any} event */
const textSize = (event) => (event.text?.length ?? 0) + (event.arguments ? JSON.stringify(event.arguments).length : 0);

/** @param {any} value @param {number} max @returns {any} */
function truncateStrings(value, max) {
  if (typeof value === "string") return value.slice(0, max);
  if (Array.isArray(value)) return value.map((item) => truncateStrings(item, max));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncateStrings(item, max)]));
  return value;
}

/** @param {any} event @param {number} budget */
function boundedEvent(event, budget) {
  if (size(event) <= budget) return event;
  for (const field of ["text", "arguments"]) {
    if (event[field] === undefined) continue;
    const original = event[field];
    let low = 0, high = field === "text" ? original.length : JSON.stringify(original).length, best = null;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      let value;
      value = field === "text" ? original.slice(0, mid) : truncateStrings(original, mid);
      if (value === undefined) { high = mid - 1; continue; }
      const candidate = { ...event, [field]: value, truncated: true };
      if (size(candidate) <= budget) { best = candidate; low = mid + 1; } else high = mid - 1;
    }
    if (best) return best;
  }
  if (event.arguments !== undefined) {
    const { arguments: _arguments, ...withoutArguments } = event;
    const fallback = { ...withoutArguments, argumentsUnavailable: true, truncated: true };
    if (size(fallback) <= budget) return fallback;
    if (typeof fallback.text === "string") return boundedEvent(fallback, budget);
  }
  return null;
}

/** @param {any} snapshot @param {any[]} events @param {{budget?:number, manifestBudget?:number}} [options] */
export function selectEvidence(snapshot, events, { budget = EVIDENCE_BUDGET, manifestBudget = MANIFEST_BUDGET } = {}) {
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > EVIDENCE_BUDGET || !Number.isSafeInteger(manifestBudget) || manifestBudget < 0 || manifestBudget > MANIFEST_BUDGET) throw new RangeError("Budget exceeds evidence contract");
  /** @type {{event:any,index:number}[]} */
  const all = events.map((event, index) => ({ event, index }));
  /** @type {Map<string,any>} */
  const chosen = new Map();
  /** @param {{event:any,index:number}} item @param {number} [allowance] */
  const add = (item, allowance = budget) => {
    if (chosen.has(item.event.ref)) return true;
    const current = [...chosen.values()];
    const used = size(current);
    const bounded = boundedEvent(item.event, Math.min(allowance, budget - used - (current.length ? 1 : 0)));
    if (!bounded) return false;
    chosen.set(item.event.ref, bounded); return true;
  };
  const users = all.filter(({event}) => event.kind === "user");
  const lastUserIndex = users.at(-1)?.index ?? -1;
  const outcome = [...all].reverse().find(({event,index}) => index > lastUserIndex && event.kind === "assistant" && event.text);
  const priority = [...new Map([...(users.length ? [users[0], ...(users.length > 1 ? users.slice(-1) : [])] : []), ...(outcome ? [outcome] : [])].map(item=>[item.event.ref,item])).values()];
  const priorityAllowance = Math.max(0, Math.floor((budget - 2) / Math.max(1, priority.length)));
  for (const item of priority) add(item, priorityAllowance);
  const failures = all.filter(({event}) => event.kind === "tool-result" && event.isError === true);
  // Reserve equal room for a correlated failure and its subsequent call/result pair.
  for (const [failureIndex, failed] of failures.entries()) {
    const ambiguousFailure = failed.event.correlationAmbiguous || failed.event.correlationStatus === "ambiguous";
    const call = ambiguousFailure ? undefined : all.filter(({event,index}) => index < failed.index && event.kind === "tool-call" && event.toolCallId === failed.event.toolCallId && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous").at(-1);
    const recoveryCall = ambiguousFailure ? undefined : all.find(({event,index}) => index > failed.index && event.kind === "tool-call" && (!failed.event.toolName || event.toolName === failed.event.toolName) && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous" && all.some(({event: result, index: resultIndex}) => resultIndex > index && result.kind === "tool-result" && result.toolCallId === event.toolCallId && (!event.toolName || result.toolName === event.toolName) && result.isError === false && !result.correlationAmbiguous && result.correlationStatus !== "ambiguous"));
    const recovery = recoveryCall && all.find(({event,index}) => index > recoveryCall.index && event.kind === "tool-result" && event.toolCallId === recoveryCall.event.toolCallId && (!recoveryCall.event.toolName || event.toolName === recoveryCall.event.toolName) && event.isError === false && !event.correlationAmbiguous && event.correlationStatus !== "ambiguous");
    const recoveryNote = recoveryCall && all.find(({event,index}) => index > failed.index && index < recoveryCall.index && event.kind === "assistant" && event.text);
    /** @type {{event:any,index:number}[]} */
    const window=[];
    for (const item of [call, failed, recoveryNote, recoveryCall, recovery]) if (item) window.push(item);
    const remaining = Math.max(0, budget - size([...chosen.values()]));
    const perEvent = Math.floor(remaining / Math.max(1, (failures.length - failureIndex) * window.length));
    for (const item of window) add(item, perEvent);
  }
  const corrections = users.slice(1);
  for (const correction of corrections) add(correction);
  // Use remaining space for contextual events in timeline order.
  for (const item of all) add(item);

  while (size([...chosen.values()]) > budget && chosen.size) {
    const last = [...chosen.keys()].at(-1);
    if (last !== undefined) chosen.delete(last);
  }
  const supplied = all.map(({event}) => chosen.get(event.ref)).filter((/** @type {any} */ event) => event !== undefined);
  const suppliedRefs = new Set(supplied.map((event) => event.ref));
  const omitted = all.filter(({event}) => !suppliedRefs.has(event.ref));
  const excerptedChars = all.reduce((total, {event}) => { const included = chosen.get(event.ref); return total + (included ? Math.max(0, textSize(event) - textSize(included)) : 0); }, 0);
  const anchors = all.filter(({event}) => suppliedRefs.has(event.ref)).map(({index}) => index);
  const manifestCandidates = all.filter(({event,index}) => !suppliedRefs.has(event.ref) && anchors.some((anchor) => Math.abs(anchor-index) <= 2));
  /** @type {any[]} */
  const availableRefs = [];
  let manifestSize = 2;
  for (const {event,index} of manifestCandidates) {
    const ref = { ref:event.ref, entryId:event.entryId, line:event.line, kind:event.kind, timelineIndex:index };
    const next = size(ref) + (availableRefs.length ? 1 : 0);
    if (manifestSize + next > manifestBudget) break;
    availableRefs.push(ref); manifestSize += next;
  }
  const omittedCharCount = omitted.reduce((n,{event})=>n+textSize(event),0)+excerptedChars;
  const sourceWarnings = [...(snapshot.warnings ?? [])];
  const warnings = [...sourceWarnings];
  if (!outcome || !suppliedRefs.has(outcome.event.ref)) warnings.push("Final outcome unavailable in supplied evidence");
  if (failures.length) warnings.push("Failure/recovery evidence incomplete; chronology does not establish causal linkage");
  if (omitted.length) warnings.push(`${omitted.length} evidence events omitted`);
  if (availableRefs.length < manifestCandidates.length) warnings.push(`${manifestCandidates.length - availableRefs.length} contextual refs omitted from manifest`);
  const warningList = [];
  let warningBytes = 2;
  if (budget < 2 || supplied.length === 0) warnings.push("Insufficient evidence budget to include a minimum event record");
  for (const warning of [...new Set(warnings)]) {
    if (warningBytes + Buffer.byteLength(JSON.stringify(warning)) + 1 > 1_000) break;
    warningList.push(warning); warningBytes += Buffer.byteLength(JSON.stringify(warning)) + 1;
  }
  /** @type {any} */
  const bundle = { sourceId:snapshot.sourceId, events:supplied, availableRefs, omittedEventCount:omitted.length, omittedCharCount, warnings:warningList, selectionVersion:SELECTION_VERSION,
    accounting:{ evidenceBytes:supplied.reduce((n,e)=>n+size(e),0), manifestBytes:Buffer.byteLength(JSON.stringify(availableRefs)), warningBytes:Buffer.byteLength(JSON.stringify(warningList)), metadataBytes:size({sourceId:snapshot.sourceId, omittedEventCount:omitted.length, omittedCharCount, selectionVersion:SELECTION_VERSION}), warningsOmitted:Math.max(0,new Set(warnings).size-warningList.length), manifestRefsOmitted:Math.max(0,manifestCandidates.length-availableRefs.length), promptContextTokens:null } };
  bundle.accounting.evidenceBytes = Buffer.byteLength(JSON.stringify(bundle.events), "utf8");
  bundle.insufficientEvidence = budget < 2 || supplied.length === 0;
  if (bundle.accounting.evidenceBytes > budget && !bundle.insufficientEvidence) throw new Error("Evidence serialization budget exceeded");
  sourceWarningsByBundle.set(bundle, sourceWarnings);
  return bundle;
}

/** Addressable refs are not citation-eligible unless supplied in this request. */
/** @param {any} source @param {string[]} refs @param {string[]} [suppliedRefs] */
export function resolveEvidenceRefs(source, refs, suppliedRefs = []) {
  if (!Array.isArray(refs) || new Set(refs).size !== refs.length || refs.some((ref) => typeof ref !== "string" || ref.includes("..") || ref.includes("/") || ref.includes("\\"))) throw new Error("Invalid evidence refs");
  /** @type {any[]} */
  const events = Array.isArray(source) ? source : source.events;
  const index = new Map(events.map((event) => [event.ref,event]));
  if (refs.some((ref) => !index.has(ref))) throw new Error("Unknown or foreign evidence reference");
  if (refs.some((ref) => !suppliedRefs.includes(ref))) throw new Error("Citation was not supplied to judge");
  return refs.map((ref) => index.get(ref));
}

/** @param {any} bundle @param {any} sourceResult @param {string[]} refs @param {{budget?:number, manifestBudget?:number}} [options] */
/** @param {any} bundle @param {any} sourceResult @param {string[]} refs @param {{budget?:number, manifestBudget?:number}} [options] */
export function expandEvidence(bundle, sourceResult, refs, { budget = EVIDENCE_BUDGET, manifestBudget = MANIFEST_BUDGET } = {}) {
  if (bundle.expansionUsed) throw new Error("Only one evidence expansion is permitted");
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > EVIDENCE_BUDGET || !Number.isSafeInteger(manifestBudget) || manifestBudget < 0 || manifestBudget > MANIFEST_BUDGET) throw new RangeError("Budget exceeds evidence contract");
  if (sourceResult.snapshot.sourceId !== bundle.sourceId) throw new Error("Foreign source snapshot");
  if (!Array.isArray(refs) || refs.length > 10 || new Set(refs).size !== refs.length) throw new Error("Invalid or duplicate expansion refs");
  const offered = new Set(bundle.availableRefs.map((/** @type {any} */ item)=>item.ref));
  if (refs.some(ref=>!offered.has(ref))) throw new Error("Reference was not offered for expansion");
  const known = bundle.events.map((/** @type {any} */ e)=>e.ref);
  const sourceIndex = new Map(sourceResult.events.map((/** @type {any} */ event) => [event.ref, event]));
  if (refs.some((ref) => !sourceIndex.has(ref))) throw new Error("Unknown or foreign evidence reference");
  const sourceOrder = new Map(sourceResult.events.map((/** @type {any} */ event, /** @type {number} */ index) => [event.ref, index]));
  const additions = refs.map((ref) => sourceIndex.get(ref)).sort((/** @type {any} */ a, /** @type {any} */ b) => sourceOrder.get(a.ref) - sourceOrder.get(b.ref));
  const selected = new Map(bundle.events.map((/** @type {any} */ e)=>[e.ref,e]));
  const minimums = additions.map((/** @type {any} */ event) => {
    const minimum = { ...event, truncated: true };
    if (typeof event.text === "string") minimum.text = "";
    if (event.arguments !== undefined) { delete minimum.arguments; minimum.argumentsUnavailable = true; }
    return size(event) <= size(minimum) ? event : minimum;
  });
  const minimumBytes = minimums.reduce((total, event) => total + size(event), 2 + Math.max(0, minimums.length - 1));
  if (minimumBytes > budget) throw new Error("Expansion evidence records cannot fit budget");
  const contentShare = additions.length ? Math.floor((budget - minimumBytes) / additions.length) : 0;
  const extra = additions.map((/** @type {any} */ event, /** @type {number} */ index) => {
    const allowance = size(minimums[index]) + contentShare;
    const bounded = boundedEvent(event, allowance);
    if (!bounded) throw new Error("Expansion evidence cannot fit budget");
    return bounded;
  });
  const expandedBytes = Buffer.byteLength(JSON.stringify(extra));
  if (expandedBytes > budget || Buffer.byteLength(JSON.stringify([...selected.values(), ...extra])) > EVIDENCE_BUDGET * 2) throw new Error("Expansion exceeds serialized evidence budget");
  for (const event of extra) selected.set(event.ref, event);
  const order = new Map(sourceResult.events.map((/** @type {any} */ e, /** @type {number} */ i)=>[e.ref,i]));
  const events=[...selected.values()].sort((/** @type {any} */ a, /** @type {any} */ b)=>order.get(a.ref)-order.get(b.ref));
  const missing=sourceResult.events.filter((/** @type {any} */ e)=>!selected.has(e.ref));
  const anchors=events.map(e=>order.get(e.ref));
  const availableRefs=[];
  let manifestBytes=2;
  for (const [timelineIndex,event] of sourceResult.events.entries()) {
    if (selected.has(event.ref) || !anchors.some(anchor=>Math.abs(anchor-timelineIndex)<=2)) continue;
    const ref={ref:event.ref,entryId:event.entryId,line:event.line,kind:event.kind,timelineIndex};
    const next=size(ref)+(availableRefs.length?1:0);
    if (manifestBytes+next>manifestBudget) break;
    availableRefs.push(ref); manifestBytes+=next;
  }
  const omittedCharCount=missing.reduce((/** @type {number} */ n, /** @type {any} */ e)=>n+textSize(e),0)+sourceResult.events.reduce((/** @type {number} */ n, /** @type {any} */ e)=>n+(selected.has(e.ref)?Math.max(0,textSize(e)-textSize(selected.get(e.ref))):0),0);
  const suppliedRefs=new Set(events.map(event=>event.ref));
  const lastUserIndex=sourceResult.events.reduce((/** @type {number} */ last, /** @type {any} */ event, /** @type {number} */ index)=>event.kind==="user"?index:last,-1);
  const outcome=sourceResult.events.findLast((/** @type {any} */ event, /** @type {number} */ index)=>index>lastUserIndex&&event.kind==="assistant"&&event.text);
  const failures=sourceResult.events.filter((/** @type {any} */ event)=>event.kind==="tool-result"&&event.isError===true);
  const warnings=[...(sourceResult.snapshot.warnings ?? sourceWarningsByBundle.get(bundle) ?? [])];
  if(!outcome||!suppliedRefs.has(outcome.ref)) warnings.push("Final outcome unavailable in supplied evidence");
  if(failures.length) warnings.push("Failure/recovery evidence incomplete; chronology does not establish causal linkage");
  if(missing.length) warnings.push(`${missing.length} evidence events omitted`);
  if(availableRefs.length<sourceResult.events.filter((/** @type {any} */ event)=>!suppliedRefs.has(event.ref)&&anchors.some(anchor=>Math.abs(anchor-order.get(event.ref))<=2)).length) warnings.push("Contextual refs omitted from manifest");
  const warningList=[];
  let warningBytes=2;
  for(const warning of [...new Set(warnings)]) { const next=Buffer.byteLength(JSON.stringify(warning))+1; if(warningBytes+next>1_000) break; warningList.push(warning); warningBytes+=next; }
  const warningsOmitted=Math.max(0,new Set(warnings).size-warningList.length);
  const eligibleManifestRefs=sourceResult.events.filter((/** @type {any} */ event)=>!suppliedRefs.has(event.ref)&&anchors.some(anchor=>Math.abs(anchor-order.get(event.ref))<=2)).length;
  const expanded={...bundle,events,availableRefs,omittedEventCount:missing.length,omittedCharCount,warnings:warningList,expansionUsed:true,suppliedRefs:[...new Set([...(bundle.suppliedRefs??known),...refs])].sort((a,b)=>sourceOrder.get(a)-sourceOrder.get(b)),accounting:{...bundle.accounting,evidenceBytes:Buffer.byteLength(JSON.stringify(events)),manifestBytes:Buffer.byteLength(JSON.stringify(availableRefs)),warningBytes:Buffer.byteLength(JSON.stringify(warningList)),metadataBytes:Buffer.byteLength(JSON.stringify({sourceId:bundle.sourceId,omittedEventCount:missing.length,omittedCharCount})),warningsOmitted,manifestRefsOmitted:Math.max(0,eligibleManifestRefs-availableRefs.length)}};
  sourceWarningsByBundle.set(expanded, sourceWarningsByBundle.get(bundle) ?? []);
  return expanded;
}
