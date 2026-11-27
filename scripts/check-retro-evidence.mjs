import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractCurrentBranch, extractJsonl, verifyJsonlSnapshot, selectEvidence, resolveEvidenceRefs, expandEvidence } from "../extensions/retro-evidence.mjs";

const message = (id, parentId, role, content, extra = {}) => ({ type: "message", id, parentId, timestamp: `2025-01-01T00:00:${String(id.length).padStart(2, "0")}.000Z`, message: { role, content, ...extra } });
const header = { type: "session", version: 3, id: "session-A", cwd: "/tmp/project" };
const assertNoSecret = (result, secret) => {
  assert.ok(!JSON.stringify(result.events).includes(secret), `secret leaked: ${secret}`);
  assert.ok(result.events.some((event) => event.redacted === true));
};
const assertUniqueRefs = (result) => assert.equal(new Set(result.events.map((event) => event.ref)).size, result.events.length);
const base = [
  message("u", null, "user", "Fix the stale instructions"),
  message("sys", "u", "system", "", { sections: { rules: "Use the old command" } }),
  message("a", "sys", "assistant", [
    { type: "text", text: "The instruction is stale." },
    { type: "toolCall", id: "call-fail", name: "bash", arguments: { command: "old-command" } },
  ]),
  message("r-fail", "a", "toolResult", [{ type: "text", text: "command not found" }], { toolCallId: "call-fail", toolName: "bash", isError: true }),
  message("workaround", "r-fail", "assistant", [{ type: "text", text: "The old command failed; use the workaround." }, { type: "toolCall", id: "call-ok", name: "bash", arguments: { command: "workaround" } }]),
  message("r-ok", "workaround", "toolResult", [{ type: "text", text: "worked" }], { toolCallId: "call-ok", toolName: "bash", isError: false }),
  message("conclusion", "r-ok", "assistant", [{ type: "text", text: "Workaround succeeded; task is complete." }]),
];
const siblings = [...base, message("other", "u", "user", "Sibling branch must not appear")];
const current = extractCurrentBranch([header, ...siblings.slice(0, base.length)], { sessionId: "session-A", leafId: "conclusion", cwd: "/tmp/project" });
const byText = (text) => current.events.findIndex((event) => event.text?.includes(text));
assert.ok(byText("Use the old command") < byText("command not found"));
assert.ok(byText("command not found") < byText("The old command failed; use the workaround."));
assert.ok(byText("The old command failed; use the workaround.") < byText("worked"));
assert.ok(byText("worked") < byText("Workaround succeeded"));
assert.deepEqual(current.events.filter((e) => e.kind === "tool-result").map((e) => [e.toolCallId, e.isError]), [["call-fail", true], ["call-ok", false]]);
const parallel = extractCurrentBranch([
  message("p1", null, "assistant", [{ type: "toolCall", id: "same-1", name: "read", arguments: { path: "a" } }, { type: "toolCall", id: "same-2", name: "read", arguments: { path: "b" } }]),
  message("p2", "p1", "toolResult", [{ type: "text", text: "B" }], { toolCallId: "same-2", toolName: "read", isError: false }),
  message("p3", "p2", "toolResult", [{ type: "text", text: "A" }], { toolCallId: "same-1", toolName: "read", isError: true }),
]);
assert.deepEqual(parallel.events.filter((event) => event.kind === "tool-result").map((event) => [event.toolCallId, event.text]), [["same-2", "B"], ["same-1", "A"]]);
assert.ok(!JSON.stringify(current.events).includes("Sibling branch"));
assert.equal(new Set(current.events.map((event) => event.ref)).size, current.events.length);

const branched = extractCurrentBranch([header, ...siblings], { sessionId: "session-A", leafId: "other" });
assert.ok(branched.events.some((event) => event.text === "Sibling branch must not appear"));
assert.ok(!branched.events.some((event) => event.text?.includes("Workaround succeeded")));
const orphan = extractCurrentBranch([{ type: "message", id: "x", parentId: "missing", message: { role: "user", content: "x" } }], { leafId: "x" });
assert.ok(orphan.snapshot.warnings.some((warning) => warning.includes("Orphan")));
const rootedSame = extractCurrentBranch([{ type: "message", id: "x", parentId: null, message: { role: "user", content: "x" } }], { sessionId: "same-known-session", leafId: "x" });
const orphanSame = extractCurrentBranch([{ type: "message", id: "x", parentId: "missing", message: { role: "user", content: "x" } }], { sessionId: "same-known-session", leafId: "x" });
assert.notEqual(rootedSame.snapshot.fingerprint, orphanSame.snapshot.fingerprint);
const cycle = extractCurrentBranch([
  { type: "message", id: "x", parentId: "y", message: { role: "user", content: "x" } },
  { type: "message", id: "y", parentId: "x", message: { role: "assistant", content: [] } },
], { leafId: "x" });
assert.ok(cycle.snapshot.warnings.some((warning) => warning.includes("Cyclic")));

const temp = mkdtempSync(join(tmpdir(), "retro-evidence-"));
try {
  const file = join(temp, "session.jsonl");
  const fileBytes = [header, ...base].map(JSON.stringify).join("\n") + "\n";
  writeFileSync(file, fileBytes);
  const before = readFileSync(file);
  const disk = await extractJsonl(file);
  assert.deepEqual(disk.events.map(({ ref, line, ...event }) => event), current.events.map(({ ref, line, ...event }) => event));
  assert.equal(disk.snapshot.fingerprint, current.snapshot.fingerprint);
  assert.deepEqual(disk.events.map((event) => event.ref), current.events.map((event) => event.ref));
  assert.deepEqual(readFileSync(file), before);
  const malformedFile = join(temp, "malformed.jsonl");
  writeFileSync(malformedFile, fileBytes + "malformed json\n");
  const malformedDisk = await extractJsonl(malformedFile);
  assert.ok(malformedDisk.snapshot.warnings.some((warning) => warning.includes("physical line 9")));
  assert.ok(malformedDisk.events.some((event) => event.kind === "gap" && event.line === 9));
  const emptyFile = join(temp, "empty.jsonl");
  writeFileSync(emptyFile, "");
  const emptyPromise = extractJsonl(emptyFile);
  appendFileSync(emptyFile, JSON.stringify(header) + "\n" + JSON.stringify(message("late", null, "user", "must not enter empty snapshot")) + "\n");
  const emptySnapshot = await emptyPromise;
  assert.equal(emptySnapshot.snapshot.cutoff.line, null);
  assert.equal(emptySnapshot.events.length, 0);
  const frozenFile = join(temp, "frozen.jsonl");
  writeFileSync(frozenFile, JSON.stringify(header) + "\n" + JSON.stringify(base[0]) + "\n");
  const frozenPromise = extractJsonl(frozenFile);
  appendFileSync(frozenFile, JSON.stringify(message("appended", "u", "user", "after frozen cutoff")) + "\n");
  const frozen = await frozenPromise;
  assert.ok(!frozen.events.some((event) => event.text?.includes("after frozen cutoff")));

  for (const role of ["user", "toolResult"]) {
    const malformedContent = extractCurrentBranch([{ type: "message", id: `object-content-${role}`, parentId: null, message: { role, ...(role === "toolResult" ? { toolCallId: "object-content-call", toolName: "read" } : {}), content: { unexpected: "object" } } }]);
    assert.ok(malformedContent.events.some((event) => event.kind === "gap" && event.text.includes("Malformed or unavailable message content")));
    assert.ok(malformedContent.snapshot.warnings.some((warning) => warning.includes("Malformed or unavailable message content")));
  }
  const truncatedDetails = extractCurrentBranch([{ type: "message", id: "truncated-details", parentId: null, message: { role: "toolResult", toolCallId: "truncated-details-call", toolName: "read", content: [{ type: "text", text: "partial output" }], isError: false, details: { truncation: { truncated: true } } } }]);
  assert.equal(truncatedDetails.events.find((event) => event.kind === "tool-result").truncated, true);

  const noResult = extractCurrentBranch([
    { type: "message", id: "u", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "missing-result", name: "read", arguments: { path: "x" } }] } },
  ]);
  assert.ok(noResult.events.some((event) => event.kind === "gap" && event.toolCallId === "missing-result"));
  const malformedCall = extractCurrentBranch([{ type: "message", id: "bad-args", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "bad-args-call", name: "read", arguments: "not an object" }] } }]);
  assert.ok(malformedCall.events.some((event) => event.kind === "tool-call" && event.argumentsUnavailable));
  assert.ok(malformedCall.events.some((event) => event.kind === "gap" && event.text?.includes("Malformed tool-call arguments")));

  const secretFile = extractCurrentBranch([
    { type: "message", id: "call", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "secret-call", name: "read", arguments: { path: ".env" } }] } },
    { type: "message", id: "result", parentId: "call", message: { role: "toolResult", toolCallId: "secret-call", toolName: "read", content: [{ type: "text", text: "API_KEY=fixture-secret" }], isError: false } },
  ]);
  const secretResult = secretFile.events.find((event) => event.kind === "tool-result");
  assert.equal(secretResult.text, "[REDACTED SECRET FILE CONTENT]");
  assert.equal(secretResult.redacted, true);
  assertNoSecret(secretFile, "fixture-secret");
  const reusedCallBranch = (firstPath, secondPath, replacement = false, includeSecondResult = true) => [
    header,
    message("reuse-call-1", null, "assistant", [{ type: "toolCall", id: "c", name: "read", arguments: { path: firstPath } }]),
    message("reuse-result-1", "reuse-call-1", "toolResult", [{ type: "text", text: firstPath === ".env" ? "fixture-secret-env-body" : "ordinary first result" }], { toolCallId: "c", toolName: "read", isError: false }),
    ...(replacement ? [{ type: "context_edit", id: "reuse-edit", parentId: "reuse-result-1", targetId: "reuse-result-1", replacement: { content: "fixture-secret-replacement" } }] : []),
    message("reuse-call-2", replacement ? "reuse-edit" : "reuse-result-1", "assistant", [{ type: "toolCall", id: "c", name: "read", arguments: { path: secondPath } }]),
    ...(includeSecondResult ? [message("reuse-result-2", "reuse-call-2", "toolResult", [{ type: "text", text: "ordinary later result" }], { toolCallId: "c", toolName: "read", isError: false })] : []),
  ];
  for (const entries of [
    reusedCallBranch(".env", "README.md"),
    reusedCallBranch("README.md", ".env"),
    reusedCallBranch(".env", "README.md", true),
    reusedCallBranch(".env", "README.md", false, false),
  ]) {
    const branchResult = extractCurrentBranch(entries, { leafId: entries.at(-1).id });
    const reusedFile = join(temp, `reused-${entries[1].id}-${entries.at(-1).id}.jsonl`);
    writeFileSync(reusedFile, entries.map(JSON.stringify).join("\n") + "\n");
    const fileResult = await extractJsonl(reusedFile);
    for (const result of [branchResult, fileResult]) {
      assertUniqueRefs(result);
      assert.ok(!JSON.stringify(result.events).includes("fixture-secret-env-body"));
      const firstResult = result.events.find((event) => event.kind === "tool-result" && event.entryId === "reuse-result-1");
      if (entries[1].message.content[0].arguments.path === ".env" && !entries.some((entry) => entry.type === "context_edit")) assert.equal(firstResult.text, "[REDACTED SECRET FILE CONTENT]");
      else if (!entries.some((entry) => entry.type === "context_edit")) assert.equal(firstResult.text, "ordinary first result");
      const laterResult = result.events.find((event) => event.kind === "tool-result" && event.entryId === "reuse-result-2");
      if (laterResult) {
        assert.equal(firstResult.correlationStatus, "matched");
        assert.equal(laterResult.correlationStatus, "matched");
        if (entries.find((entry) => entry.id === "reuse-call-2").message.content[0].arguments.path === ".env") assert.equal(laterResult.text, "[REDACTED SECRET FILE CONTENT]");
      }
      if (entries.some((entry) => entry.type === "context_edit")) {
        assert.ok(!JSON.stringify(result.events).includes("fixture-secret-replacement"));
        assert.equal(result.events.find((event) => event.contextReplacement).text, "[REDACTED SECRET FILE CONTENT]");
      }
      if (!entries.some((entry) => entry.id === "reuse-result-2")) assert.ok(result.events.some((event) => event.kind === "gap" && event.toolCallId === "c" && event.text.includes("not present")));
      if (entries.some((entry) => entry.type === "context_edit")) assert.equal(result.events.find((event) => event.kind === "tool-result" && event.correlationStatus)?.correlationStatus, "matched");
    }
  }
  const ambiguousReuse = extractCurrentBranch([
    message("ambiguous-call-1", null, "assistant", [{ type: "toolCall", id: "same", name: "read", arguments: { path: ".env" } }]),
    message("ambiguous-call-2", "ambiguous-call-1", "assistant", [{ type: "toolCall", id: "same", name: "read", arguments: { path: "README.md" } }]),
    message("ambiguous-result", "ambiguous-call-2", "toolResult", [{ type: "text", text: "fixture-ambiguous-secret" }], { toolCallId: "same", toolName: "read" }),
  ]);
  assert.ok(!JSON.stringify(ambiguousReuse.events).includes("fixture-ambiguous-secret"));
  assert.ok(ambiguousReuse.events.some((event) => event.kind === "gap" && event.text?.includes("ambiguous")));
  assert.equal(ambiguousReuse.events.find((event) => event.entryId === "ambiguous-result" && event.kind === "tool-result").correlationStatus, "ambiguous");
  const ambiguousFile = join(temp, "ambiguous-reuse.jsonl");
  writeFileSync(ambiguousFile, [
    message("ambiguous-call-1", null, "assistant", [{ type: "toolCall", id: "same", name: "read", arguments: { path: ".env" } }]),
    message("ambiguous-call-2", "ambiguous-call-1", "assistant", [{ type: "toolCall", id: "same", name: "read", arguments: { path: "README.md" } }]),
    message("ambiguous-result", "ambiguous-call-2", "toolResult", [{ type: "text", text: "fixture-ambiguous-secret" }], { toolCallId: "same", toolName: "read" }),
  ].map(JSON.stringify).join("\n") + "\n");
  const ambiguousDisk = await extractJsonl(ambiguousFile);
  assert.ok(!JSON.stringify(ambiguousDisk.events).includes("fixture-ambiguous-secret"));
  assert.ok(ambiguousDisk.events.some((event) => event.kind === "gap" && event.text?.includes("ambiguous")));
  assertUniqueRefs(ambiguousDisk);
  const overlappingRecords = ({ order = ["README.md", ".env"], thirdCall = false, replacement = false, complete = true } = {}) => {
    const records = [header];
    let parentId = null;
    const add = (entry) => { records.push(entry); parentId = entry.id; };
    order.forEach((path, index) => add(message(`overlap-call-${index + 1}`, parentId, "assistant", [{ type: "toolCall", id: "c", name: "read", arguments: { path } }])));
    add(message("overlap-result-1", parentId, "toolResult", [{ type: "text", text: "ordinary overlap output" }], { toolCallId: "c", toolName: "read" }));
    if (thirdCall) add(message("overlap-call-3", parentId, "assistant", [{ type: "toolCall", id: "c", name: "read", arguments: { path: "README.md" } }]));
    if (complete || thirdCall) add(message("overlap-result-2", parentId, "toolResult", [{ type: "text", text: thirdCall ? "fixture-interleaved-secret" : "fixture-overlapping-secret" }], { toolCallId: "c", toolName: "read" }));
    if (replacement) add({ type: "context_edit", id: "overlap-edit", parentId, targetId: "overlap-result-2", replacement: { content: "fixture-overlapping-replacement" } });
    if (thirdCall) add(message("overlap-result-3", parentId, "toolResult", [{ type: "text", text: "remaining ordinary result" }], { toolCallId: "c", toolName: "read" }));
    return records;
  };
  for (const scenario of [
    overlappingRecords(),
    overlappingRecords({ order: [".env", "README.md"] }),
    overlappingRecords({ thirdCall: true }),
    overlappingRecords({ replacement: true }),
    overlappingRecords({ complete: false }),
  ]) {
    const branchResult = extractCurrentBranch(scenario, { leafId: scenario.at(-1).id });
    const fixturePath = join(temp, `overlap-${scenario.length}-${scenario.at(-1).id}.jsonl`);
    writeFileSync(fixturePath, scenario.map(JSON.stringify).join("\n") + "\n");
    const sourceBytes = readFileSync(fixturePath);
    const diskResult = await extractJsonl(fixturePath);
    assert.deepEqual(readFileSync(fixturePath), sourceBytes);
    for (const result of [branchResult, diskResult]) {
      assertUniqueRefs(result);
      const secretText = JSON.stringify(result.events);
      assert.ok(!secretText.includes("fixture-overlapping-secret"));
      assert.ok(!secretText.includes("fixture-interleaved-secret"));
      assert.ok(!secretText.includes("fixture-overlapping-replacement"));
      const ambiguousResults = result.events.filter((event) => event.kind === "tool-result" && event.toolCallId === "c" && event.correlationStatus === "ambiguous");
      if (scenario.some((entry) => entry.id === "overlap-call-2")) assert.ok(ambiguousResults.length >= (scenario.some((entry) => entry.id === "overlap-result-2") ? 2 : 1));
      assert.ok(!result.events.some((event) => event.kind === "tool-result" && event.toolCallId === "c" && event.correlationStatus === "matched"));
      if (scenario.some((entry) => entry.id === "overlap-edit")) assert.ok(result.events.some((event) => event.contextReplacement && event.correlationStatus === "ambiguous" && event.text === "[REDACTED SECRET FILE CONTENT]"));
      if (scenario.some((entry) => entry.id === "overlap-call-3")) assert.ok(result.events.filter((event) => event.correlationStatus === "ambiguous").length >= 3);
      if (!scenario.some((entry) => entry.id === "overlap-result-2")) assert.ok(result.events.some((event) => event.kind === "gap" && event.text?.includes("ambiguous") && event.toolCallId === "c"));
    }
  }
  const quotedSecretFile = extractCurrentBranch([
    { type: "message", id: "quoted-secret-call", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "quoted-secret", name: "bash", arguments: { command: 'cat "/tmp/project/.env"' } }] } },
    { type: "message", id: "quoted-secret-result", parentId: "quoted-secret-call", message: { role: "toolResult", toolCallId: "quoted-secret", toolName: "bash", content: [{ type: "text", text: "QUOTED_ENV_SECRET=fixture-quoted-env-secret" }], isError: false } },
  ]);
  const quotedSecretBundle = selectEvidence(quotedSecretFile.snapshot, quotedSecretFile.events);
  assert.ok(!JSON.stringify(quotedSecretBundle).includes("fixture-quoted-env-secret"));
  assert.ok(quotedSecretBundle.events.some((event) => event.text === "[REDACTED SECRET FILE CONTENT]"));
  const nestedSecretFile = extractCurrentBranch([
    { type: "message", id: "nested-secret-result", parentId: null, message: { role: "toolResult", toolCallId: "parent-call", toolName: "codemode", content: [{ type: "text", text: "NESTED_ENV_SECRET=fixture-nested-env-secret" }], isError: false, nestedCalls: { complete: true, calls: [{ id: "nested-read", name: "read", arguments: { path: "/tmp/project/.env" }, status: "ok" }] } } },
  ]);
  const nestedSecretBundle = selectEvidence(nestedSecretFile.snapshot, nestedSecretFile.events);
  assert.ok(!JSON.stringify(nestedSecretBundle).includes("fixture-nested-env-secret"));
  assert.ok(nestedSecretBundle.events.some((event) => event.text === "[REDACTED SECRET FILE CONTENT]"));
  const separatedSecret = extractCurrentBranch([
    { type: "message", id: "separator-call", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "separator-read", name: "bash", arguments: { command: "cat /tmp/project/.env; echo done" } }] } },
    { type: "message", id: "separator-result", parentId: "separator-call", message: { role: "toolResult", toolCallId: "separator-read", toolName: "bash", content: [{ type: "text", text: "FIXTURE_SEPARATOR_SECRET=fixture-separator-secret" }], isError: false } },
  ]);
  const separatedBundle = selectEvidence(separatedSecret.snapshot, separatedSecret.events);
  const separatedEvent = separatedSecret.events.find((event) => event.kind === "tool-result");
  assert.equal(separatedEvent.redacted, true);
  assert.ok(!JSON.stringify(separatedSecret.events).includes("fixture-separator-secret"));
  assert.ok(!JSON.stringify(separatedBundle).includes("fixture-separator-secret"));
  const nestedErrorSecret = extractCurrentBranch([
    { type: "message", id: "nested-error", parentId: null, message: { role: "toolResult", toolCallId: "parent-secret", toolName: "codemode", content: [], isError: true, nestedCalls: { complete: true, calls: [{ id: "nested-secret-call", name: "read", arguments: { path: "/tmp/project/.env" }, status: "error", error: "failed reading FIXTURE_NESTED_ERROR_SECRET=fixture-nested-error-secret" }] } } },
  ]);
  const nestedErrorBundle = selectEvidence(nestedErrorSecret.snapshot, nestedErrorSecret.events);
  const nestedErrorEvent = nestedErrorSecret.events.find((event) => event.kind === "nested-call");
  assert.equal(nestedErrorEvent.redacted, true);
  assert.equal(nestedErrorEvent.toolCallId, "nested-secret-call");
  assert.equal(nestedErrorEvent.parentToolCallId, "parent-secret");
  assert.equal(nestedErrorEvent.isError, true);
  assert.ok(!JSON.stringify(nestedErrorSecret.events).includes("fixture-nested-error-secret"));
  assert.ok(!JSON.stringify(nestedErrorBundle).includes("fixture-nested-error-secret"));

  const credentialCases = [
    extractCurrentBranch([{ type: "message", id: "user-secret", parentId: null, message: { role: "user", content: "PASSWORD=fixture-user-secret" } }]),
    extractCurrentBranch([{ type: "message", id: "assistant-secret", parentId: null, message: { role: "assistant", content: [{ type: "text", text: "ACCESS_TOKEN=fixture-assistant-secret" }] } }]),
    extractCurrentBranch([{ type: "message", id: "command-secret", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "curl", name: "bash", arguments: { command: 'curl -H "Authorization: Bearer fixture-command-secret" https://example.invalid' } }] } }]),
    extractCurrentBranch([{ type: "message", id: "json-secret", parentId: null, message: { role: "toolResult", toolCallId: "json", toolName: "read", isError: false, content: [{ type: "text", text: '{"api_key":"fixture-json-secret"}' }] } }]),
  ];
  for (const [result, secret] of credentialCases.map((result, i) => [result, ["fixture-user-secret", "fixture-assistant-secret", "fixture-command-secret", "fixture-json-secret"][i]])) assertNoSecret(result, secret);
  const quotedCases = [
    { password: 'prefix" fixture-secret-suffix', keep: "unrelated" },
    { password: "single' quote \\ slash", keep: "adjacent" },
    { password: 'space and \\\"escaped delimiter', api_key: "second secret", keep: true },
  ];
  for (const [index, value] of quotedCases.entries()) {
    const structured = JSON.stringify(value);
    const result = extractCurrentBranch([{ type: "message", id: `quoted-${index}`, parentId: null, message: { role: "user", content: structured } }]);
    assert.ok(!result.events.some((event) => event.text?.includes(value.password)));
    assert.ok(result.events[0].redacted);
    assert.ok(result.events[0].text.includes('"keep"'));
    assert.doesNotThrow(() => JSON.parse(result.events[0].text));
  }
  const basicCredential = "Zml4dHVyZS11c2VyOmZpeHR1cmUtcGFzc3dvcmQ=";
  const basicCases = [
    extractCurrentBranch([{ type: "message", id: "basic-user", parentId: null, message: { role: "user", content: `Authorization: Basic ${basicCredential}` } }]),
    extractCurrentBranch([{ type: "message", id: "basic-assistant", parentId: null, message: { role: "assistant", content: [{ type: "text", text: `Authorization: Basic ${basicCredential}` }] } }]),
    extractCurrentBranch([{ type: "message", id: "basic-args", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "basic", name: "bash", arguments: { command: `curl -H 'Authorization: Basic ${basicCredential}' https://example.invalid` } }] } }]),
    extractCurrentBranch([{ type: "message", id: "basic-result", parentId: null, message: { role: "toolResult", toolCallId: "basic", content: [{ type: "text", text: `Authorization: Basic ${basicCredential}` }] } }]),
    extractCurrentBranch([{ type: "message", id: "basic-target", parentId: null, message: { role: "user", content: "original" } }, { type: "context_edit", id: "basic-edit", parentId: "basic-target", targetId: "basic-target", replacement: { content: `Authorization: Basic ${basicCredential}` } }]),
  ];
  for (const result of basicCases) {
    assert.ok(!JSON.stringify(result.events).includes(basicCredential));
    assert.ok(result.events.some((event) => event.redacted));
  }
  const quotedJsonSecret = extractCurrentBranch([{ type: "message", id: "quoted-json-secret", parentId: null, message: { role: "user", content: JSON.stringify({ password: "quoted fixture secret with spaces" }) } }]);
  assert.equal(JSON.parse(quotedJsonSecret.events[0].text).password, "[REDACTED]");

  const nested = extractCurrentBranch([
    { type: "message", id: "n", parentId: null, message: { role: "toolResult", toolCallId: "parent", toolName: "bash", content: [], isError: false, nestedCalls: { complete: false, calls: [
      { id: "n1", name: "read", arguments: { password: "nested-secret" }, argumentsBytes: 20, status: "error", durationMs: 8, error: "failed" },
      { id: "n2", name: "grep", status: "unfinished" },
    ] } } },
  ]);
  const nestedEvents = nested.events.filter((event) => event.kind === "nested-call");
  assert.equal(new Set(nestedEvents.map((event) => event.ref)).size, 2);
  assert.equal(nestedEvents[0].arguments.password, "[REDACTED]");
  assert.equal(nestedEvents[0].durationMs, 8);
  assert.equal(nestedEvents[0].argumentsBytes, 20);
  assert.ok(nestedEvents.every((event) => event.truncated));
  assert.ok(nested.events.some((event) => event.kind === "gap" && event.text.includes("unavailable")));

  const edits = extractCurrentBranch([
    { type: "message", id: "u", parentId: null, message: { role: "user", content: "private original text" } },
    { type: "context_edit", id: "edit", parentId: "u", targetId: "u", replacement: null },
    { type: "message", id: "u2", parentId: "edit", message: { role: "user", content: "after edit" } },
    { type: "context_edit", id: "edit2", parentId: "u2", targetId: "u2", replacement: { content: [{ type: "text", text: "replacement visible" }] } },
  ]);
  assert.ok(!JSON.stringify(edits.events).includes("private original text"));
  assert.ok(edits.events.some((event) => event.text === "replacement visible"));
  assert.ok(edits.events.some((event) => event.text?.includes("omitted from model context")));
  const latestEdit = extractCurrentBranch([
    { type: "message", id: "target", parentId: null, message: { role: "user", content: "original" } },
    { type: "context_edit", id: "e1", parentId: "target", targetId: "target", replacement: { content: "first replacement" } },
    { type: "context_edit", id: "e2", parentId: "e1", targetId: "target", replacement: { content: "latest replacement" } },
  ]);
  assert.ok(latestEdit.events.some((event) => event.text === "latest replacement"));
  assert.ok(!latestEdit.events.some((event) => event.text === "first replacement" || event.text === "original"));
  const editedExecution = extractCurrentBranch([
    { type: "message", id: "call-entry", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "edited-call", name: "bash", arguments: { command: "run" } }] } },
    { type: "message", id: "result-entry", parentId: "call-entry", message: { role: "toolResult", toolCallId: "edited-call", toolName: "bash", content: [{ type: "text", text: "suppressed result" }], isError: true } },
    { type: "context_edit", id: "hide-result", parentId: "result-entry", targetId: "result-entry", replacement: null },
  ]);
  const suppressedResult = editedExecution.events.find((event) => event.kind === "tool-result");
  assert.equal(suppressedResult.toolCallId, "edited-call");
  assert.equal(suppressedResult.isError, true);
  assert.equal(suppressedResult.text, undefined);
  assert.ok(!JSON.stringify(editedExecution.events).includes("suppressed result"));
  const secretReplacement = extractCurrentBranch([
    { type: "message", id: "replacement-call", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "c", name: "read", arguments: { path: ".env" } }] } },
    { type: "message", id: "replacement-result", parentId: "replacement-call", message: { role: "toolResult", toolCallId: "c", toolName: "read", isError: true, content: [{ type: "text", text: "original secret" }] } },
    { type: "context_edit", id: "replacement-edit", parentId: "replacement-result", targetId: "replacement-result", replacement: { content: "fixture-replacement-secret" } },
  ]);
  const replacementResult = secretReplacement.events.find((event) => event.kind === "tool-result" && event.contextReplacement);
  assert.equal(replacementResult.toolCallId, "c");
  assert.equal(replacementResult.toolName, "read");
  assert.equal(replacementResult.isError, true);
  assert.equal(replacementResult.redacted, true);
  assert.equal(replacementResult.text, "[REDACTED SECRET FILE CONTENT]");
  assert.ok(!JSON.stringify(secretReplacement.events).includes("original secret"));
  assert.ok(!JSON.stringify(secretReplacement.events).includes("fixture-replacement-secret"));

  const hugeUser = (tail) => extractCurrentBranch([{ type: "message", id: "huge-user", parentId: null, message: { role: "user", content: `${"a".repeat(100_000)}${tail}` } }]);
  const hugeA = hugeUser("A"), hugeB = hugeUser("B");
  assert.equal(hugeA.events[0].text.length, 100_000);
  assert.equal(hugeA.events[0].truncated, true);
  assert.notEqual(hugeA.snapshot.fingerprint, hugeB.snapshot.fingerprint);

  const systemArray = extractCurrentBranch([{ type: "message", id: "system-array", parentId: null, message: { role: "system", content: [{ type: "text", text: "historical rule", textSignature: "ignored-signature" }, { type: "image", data: "ignored-image" }] } }]);
  assert.ok(systemArray.events.some((event) => event.kind === "instruction" && event.text === "historical rule"));
  assert.ok(!JSON.stringify(systemArray.events).includes("ignored-signature"));
  assert.ok(!JSON.stringify(systemArray.events).includes("ignored-image"));

  const compacted = extractCurrentBranch([
    { type: "compaction", id: "compact", parentId: null, summary: "Earlier work summarized", systemMessage: { role: "system", content: "Checkpoint instruction", sections: { rules: "checkpoint rules" } } },
  ]);
  assert.ok(compacted.events.some((event) => event.kind === "instruction" && event.text === "checkpoint rules"));
  assert.ok(compacted.events.some((event) => event.kind === "gap" && event.text.includes("summarized")));

  const shell = extractCurrentBranch([{ type: "message", id: "shell", parentId: null, message: { role: "bashExecution", command: "echo x", output: "x", exitCode: 2, truncated: true, excludeFromContext: true } }]);
  assert.match(shell.events[0].text, /echo x/);
  assert.equal(shell.events[0].isError, true);
  assert.equal(shell.events[0].excludeFromContext, true);
  assert.equal(shell.events[0].toolCallId, null);
  const shellSecret = extractCurrentBranch([{ type: "message", id: "shell-secret", parentId: null, message: { role: "bashExecution", command: "cat .env", output: "API_KEY=fixture-secret", exitCode: 0, truncated: false } }]);
  assert.ok(shellSecret.events[0].text.includes("[REDACTED SECRET FILE CONTENT]"));
  assert.ok(!JSON.stringify(shellSecret.events).includes("fixture-secret"));

  const retro = [header, ...base, { type: "custom_message", id: "retro", parentId: "conclusion", customType: "retro-report", content: "report" }];
  const beforeAppend = extractCurrentBranch(retro, { sessionId: "session-A", leafId: "retro" });
  const afterAppend = extractCurrentBranch([...retro, { type: "custom_message", id: "retro-review", parentId: "retro", customType: "retro-review", content: "another report" }], { sessionId: "session-A", leafId: "retro-review" });
  assert.deepEqual(afterAppend.events.map(({ ref, ...event }) => event), beforeAppend.events.map(({ ref, ...event }) => event));
  assert.equal(beforeAppend.snapshot.fingerprint, afterAppend.snapshot.fingerprint);
  assert.equal(beforeAppend.snapshot.sourceId, afterAppend.snapshot.sourceId);
  assert.notEqual(beforeAppend.snapshot.leafId, afterAppend.snapshot.leafId);
  const ordinaryDiscussion = extractCurrentBranch([{ type: "message", id: "discussion", parentId: null, message: { role: "user", content: "# Retrospective\nPlease summarize the offsite decisions." } }, { type: "message", id: "followup", parentId: "discussion", message: { role: "assistant", content: [{ type: "text", text: "Offsite summary answer" }] } }]);
  assert.ok(ordinaryDiscussion.events.some((event) => event.text?.includes("summarize the offsite decisions")));
  assert.ok(ordinaryDiscussion.events.some((event) => event.text === "Offsite summary answer"));
  const retroReview = extractCurrentBranch([
    { type: "message", id: "r", parentId: null, message: { role: "user", content: "The user invoked `/retro`. Please fix the duplicate UI banner." } },
    { type: "message", id: "ra", parentId: "r", message: { role: "assistant", content: [{ type: "text", text: "I will fix the duplicate UI banner." }] } },
    { type: "message", id: "marker", parentId: "ra", message: { role: "user", content: "The user invoked `/retro`. Judge how the agent worked in the digest:\n# Retrospective\nReview this session" } },
    { type: "message", id: "retro-answer", parentId: "marker", message: { role: "assistant", content: [{ type: "text", text: "Retro-only answer" }] } },
    { type: "message", id: "normal", parentId: "retro-answer", message: { role: "user", content: "New normal work" } },
  ]);
  assert.deepEqual(retroReview.events.map(({ entryId, text }) => [entryId, text]), [
    ["r", "The user invoked `/retro`. Please fix the duplicate UI banner."],
    ["ra", "I will fix the duplicate UI banner."],
    ["normal", "New normal work"],
  ]);
  const retroImplementation = extractCurrentBranch([
    { type: "message", id: "plan", parentId: null, message: { role: "user", content: "# Implement accepted retro items\nApply the approved plan" } },
    { type: "message", id: "plan-answer", parentId: "plan", message: { role: "assistant", content: [{ type: "text", text: "Retro implementation output" }] } },
    { type: "message", id: "normal-after-plan", parentId: "plan-answer", message: { role: "user", content: "Continue normal task" } },
  ]);
  assert.ok(!retroImplementation.events.some((event) => event.text === "Retro implementation output"));
  assert.ok(retroImplementation.events.some((event) => event.text === "Continue normal task"));
  const retroWithExtensionMessage = extractCurrentBranch([
    { type: "message", id: "retro-start", parentId: null, message: { role: "user", content: "# Implement accepted retro items\nApply the approved plan" } },
    { type: "message", id: "retro-work", parentId: "retro-start", message: { role: "assistant", content: [{ type: "text", text: "Retro implementation output" }] } },
    { type: "custom_message", id: "other-extension", parentId: "retro-work", customType: "other-extension-notice", content: "Unrelated extension message" },
    { type: "message", id: "retro-answer", parentId: "other-extension", message: { role: "assistant", content: [{ type: "text", text: "Retro implementation answer" }] } },
    { type: "message", id: "normal-again", parentId: "retro-answer", message: { role: "user", content: "New normal work" } },
  ]);
  assert.ok(!retroWithExtensionMessage.events.some((event) => event.text === "Retro implementation output" || event.text === "Retro implementation answer"));
  assert.ok(retroWithExtensionMessage.events.some((event) => event.text === "New normal work"));

  const legacyFile = join(temp, "legacy.jsonl");
  writeFileSync(legacyFile, [JSON.stringify({ type: "message", message: { role: "user", content: "legacy one" } }), "{broken", JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "unknown" }, { type: "text", text: "legacy two" }] } })].join("\n"));
  const legacy = await extractJsonl(legacyFile);
  assert.match(legacy.snapshot.sessionId, /^legacy:/);
  assert.equal(legacy.snapshot.sessionId, legacy.snapshot.familyId);
  const memoryLegacy = extractCurrentBranch([{ type: "message", message: { role: "user", content: "memory legacy" } }]);
  assert.equal(memoryLegacy.snapshot.sessionId, extractCurrentBranch([{ type: "message", message: { role: "user", content: "memory legacy" } }]).snapshot.sessionId);
  assert.notEqual(memoryLegacy.snapshot.sessionId, extractCurrentBranch([{ type: "message", message: { role: "user", content: "another memory source" } }]).snapshot.sessionId);
  assert.equal(legacy.events[0].line, 1);
  assert.equal(legacy.events.at(-1).line, 3);
  assert.notEqual(legacy.events[0].ref, legacy.events.at(-1).ref);
  assert.ok(legacy.snapshot.warnings.some((warning) => warning.includes("physical line 2")));
  assert.ok(legacy.snapshot.warnings.some((warning) => warning.includes("Unknown assistant block")));
  const idlessSystemBranch = [
    { type: "message", message: { role: "system", content: [{ type: "text", text: "first instruction" }], sections: { first: "section one" } } },
    { type: "message", message: { role: "system", content: [{ type: "text", text: "second instruction" }], sections: { second: "section two" } } },
  ];
  const idlessSystem = extractCurrentBranch(idlessSystemBranch);
  const instructionRefs = idlessSystem.events.filter((event) => event.kind === "instruction").map((event) => event.ref);
  assert.equal(new Set(instructionRefs).size, instructionRefs.length);
  const idlessSystemFile = join(temp, "idless-system.jsonl");
  writeFileSync(idlessSystemFile, idlessSystemBranch.map(JSON.stringify).join("\n") + "\n");
  const lineInstructions = await extractJsonl(idlessSystemFile);
  assert.equal(new Set(lineInstructions.events.filter((event) => event.kind === "instruction").map((event) => event.ref)).size, 4);

  const legacyOther = join(temp, "legacy-other.jsonl");
  writeFileSync(legacyOther, readFileSync(legacyFile));
  const otherLegacy = await extractJsonl(legacyOther);
  assert.notEqual(otherLegacy.snapshot.sessionId, legacy.snapshot.sessionId);
  assert.equal((await extractJsonl(legacyFile)).snapshot.sessionId, legacy.snapshot.sessionId);
  assert.ok(!JSON.stringify(legacy.events).includes("x".repeat(500)));

  const invalidEdit = extractCurrentBranch([
    { type: "message", id: "invalid-target", parentId: null, message: { role: "user", content: "keep this" } },
    { type: "context_edit", id: "invalid-edit", parentId: "invalid-target", targetId: "invalid-target", replacement: {} },
  ]);
  assert.ok(invalidEdit.events.some((event) => event.text === "keep this"));
  assert.ok(invalidEdit.events.some((event) => event.kind === "gap" && event.text?.includes("Invalid context edit")));
  assert.ok(invalidEdit.snapshot.warnings.some((warning) => warning.includes("Invalid context edit")));
  const invalidTargets = extractCurrentBranch([
    { type: "message", id: "system-target", parentId: null, message: { role: "system", content: "historical instruction" } },
    { type: "context_edit", id: "system-edit", parentId: "system-target", targetId: "system-target", replacement: null },
    { type: "message", id: "future-target", parentId: "system-edit", message: { role: "user", content: "later" } },
    { type: "context_edit", id: "forward-edit", parentId: "future-target", targetId: "missing", replacement: null },
  ]);
  assert.ok(invalidTargets.events.some((event) => event.text === "historical instruction"));
  assert.ok(invalidTargets.events.filter((event) => event.kind === "gap").length >= 2);
  assert.ok(invalidTargets.snapshot.warnings.some((warning) => warning.includes("Invalid context edit")));
  const offBranchEdit = extractCurrentBranch([
    { type: "message", id: "branch-root", parentId: null, message: { role: "user", content: "root" } },
    { type: "message", id: "off-branch", parentId: "branch-root", message: { role: "user", content: "off-branch history" } },
    { type: "message", id: "selected", parentId: "branch-root", message: { role: "user", content: "selected branch" } },
    { type: "context_edit", id: "off-branch-edit", parentId: "selected", targetId: "off-branch", replacement: null },
  ], { leafId: "off-branch-edit" });
  assert.ok(offBranchEdit.events.some((event) => event.text === "Invalid context edit target off-branch at off-branch-edit"));
  assert.ok(offBranchEdit.events.some((event) => event.text === "selected branch"));
  for (const [index, parentId] of [7, true, false, "", {}, [], JSON.parse('{"toString":null}')].entries()) {
    const entry = { type: "message", id: `invalid-parent-${index}`, parentId, message: { role: "user", content: "no fabricated root" } };
    const malformedParent = extractCurrentBranch([entry], { leafId: entry.id });
    assert.ok(malformedParent.snapshot.warnings.some((warning) => warning.includes("parentId")));
    assert.ok(malformedParent.events.some((event) => event.kind === "gap" && event.text?.includes("parentId")));
    assert.doesNotThrow(() => extractCurrentBranch([entry], { leafId: entry.id }));
  }
  const duplicateIds = extractCurrentBranch([
    { type: "message", id: "dup", parentId: null, message: { role: "user", content: "first" } },
    { type: "message", id: "dup", parentId: null, message: { role: "user", content: "ambiguous sibling" } },
  ]);
  assert.ok(duplicateIds.snapshot.warnings.some((warning) => warning.includes("Duplicate tree entry ID")));
  assert.ok(duplicateIds.events.some((event) => event.kind === "gap" && event.text?.includes("Duplicate tree entry ID")));
  assert.ok(!duplicateIds.events.some((event) => event.text === "ambiguous sibling"));
  const repeated = ["first", "second", "third"].map((text) => ({ type: "message", id: "repeat", parentId: null, message: { role: "user", content: text } }));
  const repeatedA = extractCurrentBranch(repeated), repeatedB = extractCurrentBranch(repeated);
  assert.deepEqual(repeatedA.events.map((event) => event.ref), repeatedB.events.map((event) => event.ref));
  assertUniqueRefs(repeatedA);
  const invalidIdEntries = ["", 0, false, {}, []].map((id, index) => ({ type: "message", id, parentId: "root", message: { role: "user", content: `invalid id ${index}` } }));
  const invalidIdBranch = [{ type: "message", id: "root", parentId: null, message: { role: "user", content: "selected root" } }, ...invalidIdEntries];
  const invalidIdA = extractCurrentBranch(invalidIdBranch, { leafId: "root" });
  const invalidIdB = extractCurrentBranch(invalidIdBranch, { leafId: "root" });
  assertUniqueRefs(invalidIdA);
  assert.deepEqual(invalidIdA.events.map((event) => event.ref), invalidIdB.events.map((event) => event.ref));
  assert.ok(invalidIdA.events.every((event) => event.line === null));
  assert.ok(!invalidIdA.events.some((event) => event.text?.includes("invalid id")));
  assert.ok(invalidIdA.snapshot.warnings.some((warning) => warning.includes("missing ID")));
  const invalidSibling = extractCurrentBranch([
    { type: "message", id: "root", parentId: null, message: { role: "user", content: "root" } },
    { type: "message", id: "selected-leaf", parentId: "root", message: { role: "user", content: "selected" } },
    { type: "message", id: "sibling", parentId: "root", message: { role: "user", content: "sibling" } },
    { type: "message", id: "", parentId: "sibling", message: { role: "user", content: "sibling invalid record" } },
  ], { leafId: "selected-leaf" });
  assert.ok(!JSON.stringify(invalidSibling.events).includes("sibling invalid record"));

  const malformed = extractCurrentBranch([
    { type: "custom_message", id: "bad-custom", parentId: null, customType: 12 },
    { type: "message", id: "bad-message", parentId: "bad-custom", message: null },
    { type: "message", id: "bad-nested", parentId: "bad-message", message: { role: "toolResult", content: [], nestedCalls: { complete: false, calls: [null] } } },
  ]);
  assert.ok(malformed.snapshot.warnings.length >= 3);
  assert.equal(new Set(malformed.events.map((event) => event.ref)).size, malformed.events.length);
  const invalidParentFile = join(temp, "invalid-parents.jsonl");
  writeFileSync(invalidParentFile, [header, ...[{}, [], 12, true, ""].map((parentId, index) => ({ type: "message", id: `bad-parent-${index}`, parentId, message: { role: "user", content: "invalid ancestry" } }))].map(JSON.stringify).join("\n") + "\n");
  const invalidParentDisk = await extractJsonl(invalidParentFile);
  assert.ok(invalidParentDisk.snapshot.warnings.some((warning) => warning.includes("Malformed parentId")));
  assertUniqueRefs(invalidParentDisk);
  const invalidIdFile = join(temp, "invalid-ids.jsonl");
  writeFileSync(invalidIdFile, [header, { type: "message", id: "root", parentId: null, message: { role: "user", content: "selected root" } }, ...invalidIdEntries].map(JSON.stringify).join("\n") + "\n");
  const invalidIdDiskA = await extractJsonl(invalidIdFile), invalidIdDiskB = await extractJsonl(invalidIdFile);
  assertUniqueRefs(invalidIdDiskA);
  assert.deepEqual(invalidIdDiskA.events.map((event) => event.ref), invalidIdDiskB.events.map((event) => event.ref));
  assert.ok(invalidIdDiskA.events.filter((event) => event.kind === "gap").every((event) => event.line !== null));
  assert.ok(invalidIdDiskA.snapshot.warnings.some((warning) => warning.includes("missing ID")));

  const duplicateFile = join(temp, "duplicates.jsonl");
  writeFileSync(duplicateFile, [header, ...["one", "two", "three"].map((text) => ({ type: "message", id: "duplicate", parentId: null, message: { role: "user", content: text } }))].map(JSON.stringify).join("\n") + "\n");
  const duplicateDiskA = await extractJsonl(duplicateFile), duplicateDiskB = await extractJsonl(duplicateFile);
  assert.equal(new Set(duplicateDiskA.events.map((event) => event.ref)).size, duplicateDiskA.events.length);
  assert.deepEqual(duplicateDiskA.events.map((event) => event.ref), duplicateDiskB.events.map((event) => event.ref));

  const missingIdFile = join(temp, "missing-id.jsonl");
  writeFileSync(missingIdFile, [
    { type: "session", version: 3, id: "missing-id-session" },
    { type: "message", id: "known-root", parentId: null, message: { role: "user", content: "known" } },
    { type: "message", parentId: "known-root", message: { role: "user", content: "unaddressable" } },
    { type: "message", id: "known-leaf", parentId: "known-root", message: { role: "assistant", content: [{ type: "text", text: "leaf" }] } },
  ].map(JSON.stringify).join("\n") + "\n");
  const missingIdResult = await extractJsonl(missingIdFile);
  assert.ok(missingIdResult.snapshot.warnings.some((warning) => warning.includes("missing ID")));
  assert.ok(missingIdResult.events.some((event) => event.kind === "gap" && event.line === 3));
  assert.ok(!missingIdResult.events.some((event) => event.text === "unaddressable"));
  const forkOriginal = await extractJsonl(missingIdFile);
  const directForkFile = join(temp, "direct-fork.jsonl"), nestedForkFile = join(temp, "nested-fork.jsonl");
  writeFileSync(directForkFile, JSON.stringify({ type: "session", version: 3, id: "direct", parentSession: "/untrusted/original.jsonl" }) + "\n");
  writeFileSync(nestedForkFile, JSON.stringify({ type: "session", version: 3, id: "nested", parentSession: "/untrusted/direct.jsonl" }) + "\n");
  const directFork = await extractJsonl(directForkFile), nestedFork = await extractJsonl(nestedForkFile);
  assert.equal(forkOriginal.snapshot.familyId, forkOriginal.snapshot.sessionId);
  assert.equal(directFork.snapshot.familyId, directFork.snapshot.sessionId);
  assert.equal(nestedFork.snapshot.familyId, nestedFork.snapshot.sessionId);
  assert.ok(directFork.snapshot.warnings.some((warning) => warning.includes("Fork family unverifiable")));
  assert.ok(nestedFork.snapshot.warnings.some((warning) => warning.includes("Fork family unverifiable")));
  const unknown = extractCurrentBranch([{ type: "future_entry_kind", id: "future", parentId: null, hugeUnused: "not retained" }]);
  assert.ok(unknown.snapshot.warnings.some((warning) => warning.includes("Unknown entry type")));
  assert.ok(unknown.events.some((event) => event.kind === "gap"));

  const largeFile = join(temp, "large-unused.jsonl");
  const unused = "x".repeat(200_000);
  writeFileSync(largeFile, JSON.stringify({ type: "message", id: "large", parentId: null, message: { role: "assistant", content: [{ type: "text", text: "kept" }], thinkingSignature: unused, diagnostics: { unused } }, details: unused }));
  const normalized = await extractJsonl(largeFile);
  assert.deepEqual(normalized.events.map((event) => event.text), ["kept"]);
  assert.ok(!JSON.stringify(normalized).includes(unused));

  const retroContextEdit = extractCurrentBranch([
    { type: "message", id: "private", parentId: null, message: { role: "user", content: "ORIGINAL TEXT EXPLICITLY OMITTED" } },
    { type: "custom_message", id: "retro-prompt", parentId: "private", customType: "retro-prompt", content: "review" },
    { type: "context_edit", id: "retro-edit", parentId: "retro-prompt", targetId: "private", replacement: null },
    { type: "message", id: "after-retro", parentId: "retro-edit", message: { role: "user", content: "New normal user work" } },
  ]);
  assert.ok(!JSON.stringify(retroContextEdit.events).includes("ORIGINAL TEXT EXPLICITLY OMITTED"));
  assert.ok(retroContextEdit.events.some((event) => event.text === "New normal user work"));
  assert.ok(retroContextEdit.events.some((event) => event.text?.includes("omitted from model context")));
  const thinkingReplacement = extractCurrentBranch([
    { type: "message", id: "assistant-original", parentId: null, message: { role: "assistant", content: [{ type: "text", text: "old" }] } },
    { type: "context_edit", id: "assistant-edit", parentId: "assistant-original", targetId: "assistant-original", replacement: { content: [{ type: "thinking", thinking: "private" }, { type: "text", text: "sanitized replacement" }] } },
  ]);
  assert.ok(thinkingReplacement.events.some((event) => event.text === "sanitized replacement"));
  assert.ok(!JSON.stringify(thinkingReplacement.events).includes("private"));

  const malformedPath = extractCurrentBranch([{ type: "message", id: "unsafe-args", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "unsafe", name: "read", arguments: { path: { toString: null } } }] } }]);
  assert.ok(malformedPath.events.some((event) => event.kind === "tool-call" && event.arguments.path.toString === null));
  const privateKey = extractCurrentBranch([
    { type: "message", id: "key-call", parentId: null, message: { role: "assistant", content: [{ type: "toolCall", id: "key-read", name: "read", arguments: { path: ".ssh/id_ed25519" } }] } },
    { type: "message", id: "key-result", parentId: "key-call", message: { role: "toolResult", toolCallId: "key-read", toolName: "read", isError: false, content: [{ type: "text", text: "-----BEGIN OPENSSH PRIVATE KEY-----\\nfixture-private-key\\n-----END OPENSSH PRIVATE KEY-----" }] } },
  ]);
  assert.ok(!JSON.stringify(privateKey.events).includes("fixture-private-key"));
  assert.ok(privateKey.events.some((event) => event.redacted === true));
  const barePrivateKey = "-----BEGIN OPENSSH PRIVATE KEY-----\nfixture-private-key-body\n-----END OPENSSH PRIVATE KEY-----";
  for (const result of [
    extractCurrentBranch([{ type: "message", id: "key-result", parentId: null, message: { role: "toolResult", toolCallId: "key", toolName: "read", isError: false, content: [{ type: "text", text: barePrivateKey }] } }]),
    extractCurrentBranch([{ type: "message", id: "key-target", parentId: null, message: { role: "user", content: "original" } }, { type: "context_edit", id: "key-edit", parentId: "key-target", targetId: "key-target", replacement: { content: barePrivateKey } }]),
    extractCurrentBranch([{ type: "message", id: "key-shell", parentId: null, message: { role: "bashExecution", command: "cat backup.txt", output: barePrivateKey, exitCode: 0 } }]),
  ]) {
    assert.ok(!JSON.stringify(result.events).includes("fixture-private-key-body"));
    assert.ok(result.events.some((event) => event.redacted));
  }
  const publicKey = extractCurrentBranch([{ type: "message", id: "public-key", parentId: null, message: { role: "user", content: "ssh-ed25519 AAAAFixture public key" } }]);
  assert.ok(publicKey.events[0].text.includes("ssh-ed25519"));
  const unknownUser = extractCurrentBranch([{ type: "message", id: "future-user", parentId: null, message: { role: "user", content: [{ type: "future_payload", data: "ignored" }, { type: "text", text: "available text" }] } }]);
  assert.ok(unknownUser.events.some((event) => event.text === "available text"));
  assert.ok(unknownUser.events.some((event) => event.kind === "gap" && event.text.includes("Unknown or malformed content block")));

  const headerlessNormal = [{ type: "message", message: { role: "user", content: "same normal source" } }];
  const headerlessBefore = extractCurrentBranch(headerlessNormal);
  const headerlessAfter = extractCurrentBranch([...headerlessNormal, { type: "custom_message", customType: "retro-prompt", content: "Retro-only append" }]);
  assert.equal(headerlessBefore.snapshot.sessionId, headerlessAfter.snapshot.sessionId);
  assert.equal(headerlessBefore.snapshot.fingerprint, headerlessAfter.snapshot.fingerprint);
  assert.deepEqual(headerlessBefore.events.map((event) => event.ref), headerlessAfter.events.map((event) => event.ref));
  const overlapping = [
    message("reuse-user", null, "user", "Investigate reuse"),
    message("reuse-a1", "reuse-user", "assistant", [{ type: "toolCall", id: "reused", name: "read", arguments: { path: "old" } }]),
    message("reuse-r1", "reuse-a1", "toolResult", [{ type: "text", text: "earlier success" }], { toolCallId: "reused", toolName: "read", isError: false }),
    message("reuse-a2", "reuse-r1", "assistant", [{ type: "toolCall", id: "reused", name: "read", arguments: { path: "new-1" } }, { type: "toolCall", id: "reused", name: "read", arguments: { path: "new-2" } }]),
    message("reuse-r2", "reuse-a2", "toolResult", [{ type: "text", text: "F".repeat(2_000) }], { toolCallId: "reused", toolName: "read", isError: true }),
    message("reuse-a3", "reuse-r2", "assistant", [{ type: "toolCall", id: "recovery-call", name: "read", arguments: { path: "fixed" } }]),
    message("reuse-r3", "reuse-a3", "toolResult", [{ type: "text", text: "recovery" }], { toolCallId: "recovery-call", toolName: "read", isError: false }),
    message("reuse-final", "reuse-r3", "assistant", [{ type: "text", text: "Finished" }]),
  ];
  const overlapResult=extractCurrentBranch([header,...overlapping],{sessionId:"session-A",leafId:"reuse-final",cwd:"/tmp/project"});
  const earlierSuccess=overlapResult.events.find(event=>event.kind==="tool-result"&&event.toolCallId==="reused"&&event.isError===false);
  assert.equal(earlierSuccess.correlationStatus,"matched");
  const ambiguousFailure=overlapResult.events.find(event=>event.kind==="tool-result"&&event.toolCallId==="reused"&&event.isError===true);
  assert.equal(ambiguousFailure.correlationStatus,"ambiguous");
  const overlapBundle=selectEvidence(overlapResult.snapshot,overlapResult.events,{budget:12_000});
  assert.ok(overlapBundle.warnings.some(warning=>warning.includes("incomplete")));
  const overlapEmptyExpansion=expandEvidence(overlapBundle,overlapResult,[]);
  assert.ok(overlapEmptyExpansion.warnings.some(warning=>warning.includes("incomplete")));
  assert.deepEqual(overlapEmptyExpansion.events.map(event=>event.ref),overlapBundle.events.map(event=>event.ref));
  const stable = extractCurrentBranch([header, ...base], { sessionId: "session-A", leafId: "conclusion", cwd: "/tmp/project" });
  const siblingFile = join(temp, "sibling.jsonl");
  writeFileSync(siblingFile, [header, base[0], message("unrelated", "u", "user", "sibling"), ...base.slice(1)].map(JSON.stringify).join("\n") + "\n");
  const siblingDisk = await extractJsonl(siblingFile);
  assert.equal(siblingDisk.snapshot.fingerprint, current.snapshot.fingerprint);
  assert.deepEqual(siblingDisk.events.map((event) => event.ref), current.events.map((event) => event.ref));
  assert.equal(stable.snapshot.fingerprint, current.snapshot.fingerprint);
  assert.deepEqual(stable.events.map((event) => event.ref), current.events.map((event) => event.ref));
  const changed = extractCurrentBranch([header, ...base.slice(0, -1), message("conclusion", "r-fail", "assistant", [{ type: "text", text: "Changed conclusion" }])], { sessionId: "session-A", leafId: "conclusion", cwd: "/tmp/project" });
  assert.notEqual(changed.snapshot.fingerprint, current.snapshot.fingerprint);
  assert.notEqual(changed.snapshot.sourceId, current.snapshot.sourceId);
  const changedInstruction = extractCurrentBranch([header, ...base.map((entry) => entry.id === "sys" ? { ...entry, message: { ...entry.message, sections: { rules: "Use the new command" } } } : entry)], { sessionId: "session-A", leafId: "conclusion", cwd: "/tmp/project" });
  assert.notEqual(changedInstruction.snapshot.fingerprint, current.snapshot.fingerprint);

  const sample = (ref, kind, text, extra = {}) => ({ ref, entryId: ref, line: null, timestamp: null, kind, text, truncated: false, ...extra });
  const tinySnapshot = { sourceId: "src-fixture", warnings: [] };
  const hugeWarningBundle=selectEvidence({ ...tinySnapshot, warnings:["W".repeat(50_000)] }, []);
  assert.ok(Buffer.byteLength(JSON.stringify(hugeWarningBundle)) < 5_000, "source warning content must not leak into model bundle");
  assert.ok(hugeWarningBundle.accounting.warningsOmitted > 0);
  assert.equal(hugeWarningBundle.accounting.warningBytes,Buffer.byteLength(JSON.stringify(hugeWarningBundle.warnings)));
  assert.equal(hugeWarningBundle.accounting.manifestBytes,Buffer.byteLength(JSON.stringify(hugeWarningBundle.availableRefs)));
  assert.ok(hugeWarningBundle.accounting.warningsOmitted>0);
  const oversized = sample("oversized", "user", "x".repeat(400));
  assert.doesNotThrow(() => selectEvidence(tinySnapshot, [oversized], { budget: 100 }));
  const giantArgs = { ...sample("args", "tool-call", undefined), text: undefined, arguments: { command: "🚀\\\"".repeat(500) } };
  const boundedArgs = selectEvidence(tinySnapshot, [giantArgs], { budget: 200 });
  assert.equal(boundedArgs.events.length, 1);
  assert.equal(boundedArgs.events[0].truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(boundedArgs.events)) <= 200);
  const structuredArgs={...sample("structured-args","tool-call",undefined),text:undefined,arguments:{["K".repeat(500)]:"V".repeat(500),nested:{values:Array.from({length:100},(_,i)=>`value-${i}-${"x".repeat(30)}`)}}};
  const boundedStructured=selectEvidence(tinySnapshot,[structuredArgs],{budget:220});
  assert.ok(boundedStructured.events.length===0||Buffer.byteLength(JSON.stringify(boundedStructured.events))<=220);
  assert.ok(boundedStructured.events[0]?.truncated||boundedStructured.events[0]?.argumentsUnavailable,"oversized structured arguments must become a valid bounded excerpt");
  const exactSize = Buffer.byteLength(JSON.stringify([oversized]), "utf8");
  const exactBundle = selectEvidence(tinySnapshot, [oversized], { budget: exactSize });
  assert.equal(Buffer.byteLength(JSON.stringify(exactBundle.events)), exactSize);
  const giantTextBundle = selectEvidence(tinySnapshot, [oversized], { budget: 150 });
  assert.ok(giantTextBundle.events[0].truncated);
  assert.ok(giantTextBundle.omittedCharCount > 0);
  assert.deepEqual(giantArgs.arguments, { command: "🚀\\\"".repeat(500) });
  const mixed=[sample("mixed-text","user","é\\\"".repeat(200)),{...sample("mixed-args","tool-call",undefined),text:undefined,arguments:{command:"Z\\\\".repeat(200)}},sample("mixed-omitted","gap","omitted payload")];
  const mixedBundle=selectEvidence(tinySnapshot,mixed,{budget:220});
  const chars=event=>(event.text?.length??0) + (event.arguments?JSON.stringify(event.arguments).length:0);
  const suppliedByRef=new Map(mixedBundle.events.map(event=>[event.ref,event]));
  const expectedOmittedChars=mixed.reduce((sum,event)=>{const selected=suppliedByRef.get(event.ref);return sum+(selected?Math.max(0,chars(event)-chars(selected)):chars(event));},0);
  assert.equal(mixedBundle.omittedEventCount,mixed.filter(event=>!suppliedByRef.has(event.ref)).length);
  assert.equal(mixedBundle.omittedCharCount,expectedOmittedChars);
  const reusedIdTimeline=[sample("reuse-call-old","tool-call","old call",{toolCallId:"reused",correlationStatus:"matched"}),sample("reuse-result-old","tool-result","old success",{toolCallId:"reused",isError:false,correlationStatus:"matched"}),sample("reuse-call-failed","tool-call","actual failing call",{toolCallId:"reused",correlationStatus:"matched"}),sample("reuse-result-failed","tool-result","F".repeat(3_000),{toolCallId:"reused",isError:true,correlationStatus:"matched"}),sample("other-recovery-call","tool-call","recovery",{toolCallId:"new",correlationStatus:"matched"}),sample("other-recovery-result","tool-result","R".repeat(3_000),{toolCallId:"new",isError:false,correlationStatus:"matched"})];
  const reusedBundle=selectEvidence(tinySnapshot,[sample("reuse-request","user","task"),...reusedIdTimeline,sample("reuse-outcome","assistant","done")],{budget:2_500});
  assert.ok(reusedBundle.events.some(event=>event.ref==="reuse-call-failed"));
  assert.ok(reusedBundle.events.findIndex(event=>event.ref==="reuse-call-failed")<reusedBundle.events.findIndex(event=>event.ref==="reuse-result-failed"));
  assert.ok(reusedBundle.events.some(event=>event.ref==="other-recovery-result"));
  const ambiguousBundle=selectEvidence(tinySnapshot,reusedIdTimeline.map(event=>event.ref==="reuse-result-failed"?{...event,correlationAmbiguous:true}:event),{budget:2_500});
  assert.ok(ambiguousBundle.warnings.some(warning=>warning.includes("incomplete")));
  const manyCalls=[];
  for(let i=0;i<20;i++) manyCalls.push(sample(`mc${i}-call`,`tool-call`,`c${i}`,{toolCallId:`m${i}`,correlationStatus:"matched"}),sample(`mc${i}-error`,`tool-result`,`e${i}`,{toolCallId:`m${i}`,isError:true,correlationStatus:"matched"}),sample(`mr${i}-call`,`tool-call`,`r${i}`,{toolCallId:`r${i}`,correlationStatus:"matched"}),sample(`mr${i}-result`,`tool-result`,`ok${i}`,{toolCallId:`r${i}`,isError:false,correlationStatus:"matched"}));
  const manyBundle=selectEvidence(tinySnapshot,manyCalls,{budget:12_000});
  assert.ok(Buffer.byteLength(JSON.stringify(manyBundle.events))<=12_000);
  assert.deepEqual(selectEvidence(tinySnapshot,manyCalls),manyBundle);
  const late = [sample("request", "user", "original task"), ...Array.from({ length: 30 }, (_, i) => sample(`e${i}`, "tool-result", "x".repeat(100), { isError: true, toolCallId: `c${i}` })), sample("correction", "user", "late correction"), sample("outcome", "assistant", "final outcome")];
  const lateBundle = selectEvidence(tinySnapshot, late, { budget: 600 });
  assert.ok(lateBundle.events.some((event) => event.ref === "outcome"));
  const pressure=[sample("pressure-request","user","do task"),sample("success-before","tool-result","S".repeat(8_000),{toolCallId:"before",isError:false}),sample("failed-call","tool-call","run command",{toolCallId:"fail"}),sample("failed-result","tool-result","E".repeat(8_000),{toolCallId:"fail",isError:true}),sample("recover-call","tool-call","run corrected command",{toolCallId:"recover"}),sample("recover-result","tool-result","R".repeat(8_000),{toolCallId:"recover",isError:false}),sample("success-after","tool-result","T".repeat(8_000),{toolCallId:"after",isError:false}),sample("late-correction","user","use the corrected command"),sample("pressure-outcome","assistant","task completed")];
  const pressureBundle=selectEvidence(tinySnapshot,pressure,{budget:1_500});
  for(const ref of ["pressure-request","failed-call","failed-result","recover-call","recover-result","late-correction","pressure-outcome"]) assert.ok(pressureBundle.events.some(event=>event.ref===ref),`expected representative evidence: ${ref}`);
  assert.ok(pressureBundle.events.findIndex(event=>event.ref==="failed-result")<pressureBundle.events.findIndex(event=>event.ref==="recover-result"));
  assert.ok(pressureBundle.events.some(event=>event.ref==="recover-call"));
  assert.ok(pressureBundle.events.some(event=>event.ref==="recover-result"));
  assert.ok(pressureBundle.warnings.some(w=>w.includes("Failure/recovery evidence incomplete")),"retaining plausible recovery events does not by itself establish linkage");
  const longContext=[sample("long-request","user","R".repeat(20_000)),sample("long-correction","user","late correction"),sample("long-outcome","assistant","final outcome")];
  const reserved=selectEvidence(tinySnapshot,longContext);
  assert.deepEqual(new Set(reserved.events.map(event=>event.ref)),new Set(longContext.map(event=>event.ref)));
  assert.ok(reserved.events.find(event=>event.ref==="long-request").truncated);
  assert.ok(reserved.events.some(event=>event.ref==="long-correction"));
  assert.ok(reserved.events.some(event=>event.ref==="long-outcome"));
  assert.ok(Buffer.byteLength(JSON.stringify(reserved.events))<=12_000);
  const crowdedPriority=[sample("crowded-request","user","original request"),...Array.from({length:180},(_,i)=>sample(`crowded-correction-${i}`,"user","C".repeat(100))),sample("crowded-outcome","assistant","final outcome")];
  const crowdedBundle=selectEvidence(tinySnapshot,crowdedPriority,{budget:500});
  assert.ok(crowdedBundle.events.some(event=>event.ref==="crowded-request"));
  assert.ok(crowdedBundle.events.some(event=>event.ref==="crowded-outcome"));
  assert.ok(crowdedBundle.events.some(event=>event.ref==="crowded-correction-179"),"late corrections must retain a share of reserved context");
  const noOutcome=selectEvidence(tinySnapshot,[sample("request-only","user","task")]);
  assert.ok(noOutcome.warnings.some(warning=>warning.includes("Final outcome unavailable")));
  const noRecovery=selectEvidence(tinySnapshot,[sample("failure-only","tool-result","failed",{toolCallId:"failure",isError:true})]);
  assert.ok(noRecovery.warnings.some(warning=>warning.includes("Failure/recovery evidence incomplete")));
  const lintThenRead=[sample("lint-request","user","Fix lint"),sample("lint-call","tool-call","npm run lint",{toolCallId:"lint",toolName:"bash"}),sample("lint-failed","tool-result","lint failed",{toolCallId:"lint",toolName:"bash",isError:true}),sample("read-plan","assistant","I will inspect the README",{}),sample("read-call","tool-call","read README",{toolCallId:"read",toolName:"read"}),sample("read-result","tool-result","README content ".repeat(500),{toolCallId:"read",toolName:"read",isError:false}),sample("lint-summary","assistant","Lint is still failing")];
  const lintBundle=selectEvidence(tinySnapshot,lintThenRead,{budget:700});
  assert.ok(lintBundle.warnings.some(warning=>warning.includes("Failure/recovery evidence incomplete")),"an unrelated README read must not count as lint recovery");
  const readRef=lintBundle.availableRefs.find(item=>item.ref==="read-result")?.ref;
  assert.ok(readRef,"unrelated README output should be offered as contextual evidence");
  const expandedLint=expandEvidence(lintBundle,{snapshot:tinySnapshot,events:lintThenRead},[readRef]);
  assert.ok(expandedLint.warnings.some(warning=>warning.includes("Failure/recovery evidence incomplete")),"expansion must retain the unsupported-recovery warning");
  for(const [caseIndex,narration] of ["Before I retry, check current directory.","Lint failed; before I retry, check current directory."] .entries()) {
    const prefix=`pwd-${caseIndex}`;
    const beforeRetryPwd=[sample(`${prefix}-lint-request`,"user","Fix lint"),sample(`${prefix}-lint-call`,"tool-call","npm run lint",{toolCallId:`${prefix}-lint`,toolName:"bash"}),sample(`${prefix}-lint-failed`,"tool-result","lint failed",{toolCallId:`${prefix}-lint`,toolName:"bash",isError:true}),sample(`${prefix}-note`,"assistant",narration),sample(`${prefix}-pwd-call`,"tool-call","pwd",{toolCallId:`${prefix}-pwd`,toolName:"bash"}),sample(`${prefix}-pwd-result`,"tool-result","/tmp/project",{toolCallId:`${prefix}-pwd`,toolName:"bash",isError:false}),sample(`${prefix}-summary`,"assistant","Lint is still failing"),...Array.from({length:5},(_,i)=>sample(`${prefix}-context-${i}`,"gap","Context ".repeat(4_000)))];
    const pwdBundle=selectEvidence(tinySnapshot,beforeRetryPwd,{budget:1_500});
    assert.ok(pwdBundle.events.some(event=>event.ref===`${prefix}-pwd-call`));
    assert.ok(pwdBundle.events.some(event=>event.ref===`${prefix}-pwd-result`));
    assert.ok(pwdBundle.warnings.some(warning=>warning.includes("Failure/recovery evidence incomplete")),"narration plus successful pwd does not structurally link the success to failed lint");
    const pwdExpansionRef=pwdBundle.availableRefs[0]?.ref;
    assert.ok(pwdExpansionRef,"fixture offers a contextual expansion ref");
    const expandedPwd=expandEvidence(pwdBundle,{snapshot:tinySnapshot,events:beforeRetryPwd},[pwdExpansionRef]);
    assert.ok(expandedPwd.warnings.some(warning=>warning.includes("Failure/recovery evidence incomplete")),"non-empty expansion retains the conservative recovery warning");
  }
  const planningCorrection=[sample("plan-request","user","Plan the update"),sample("plan-answer","assistant","I will update the README"),sample("unanswered-correction","user","Actually, only outline the change")];
  const planningBundle=selectEvidence(tinySnapshot,planningCorrection);
  assert.ok(planningBundle.warnings.some(warning=>warning.includes("Final outcome unavailable")));
  const expandedPlanning=expandEvidence(planningBundle,{snapshot:tinySnapshot,events:planningCorrection},[]);
  assert.ok(expandedPlanning.warnings.some(warning=>warning.includes("Final outcome unavailable")),"expansion must retain missing-outcome warning after unanswered correction");
  assert.throws(() => resolveEvidenceRefs([oversized], ["oversized"], []), /supplied|citation/i);
  assert.throws(() => resolveEvidenceRefs([oversized], ["../secret"], ["../secret"]), /Invalid/);
  const locatable={...oversized,entryId:"entry-x",blockIndex:3,line:42};
  assert.deepEqual(resolveEvidenceRefs([locatable],["oversized"],["oversized"])[0],locatable);
  assert.throws(()=>resolveEvidenceRefs([locatable],["oversized"],[]),/supplied|citation/i);
  const timeline = [sample("anchor", "user", "request"), ...Array.from({length:8},(_,i)=>sample(`mid${i}`,"assistant",`context-${i}`)), sample("extra", "assistant", "extra evidence"), sample("last", "assistant", "final")];
  const manifestBundle=selectEvidence(tinySnapshot,timeline,{budget:180,manifestBudget:100});
  const suppliedIndices=timeline.map((event,index)=>manifestBundle.events.some(selected=>selected.ref===event.ref)?index:null).filter(index=>index!==null);
  const eligibleManifestCount=timeline.filter((event,index)=>!manifestBundle.events.some(selected=>selected.ref===event.ref)&&suppliedIndices.some(anchor=>Math.abs(anchor-index)<=2)).length;
  assert.equal(manifestBundle.accounting.manifestRefsOmitted,eligibleManifestCount-manifestBundle.availableRefs.length);
  assert.ok(manifestBundle.accounting.manifestRefsOmitted>0);
  assert.ok(manifestBundle.accounting.manifestBytes<=100);
  assert.equal(manifestBundle.accounting.warningBytes,Buffer.byteLength(JSON.stringify(manifestBundle.warnings)));
  const timelineBundle=selectEvidence(tinySnapshot,timeline,{budget:180,manifestBudget:4_000});
  const expansionRef=timelineBundle.availableRefs[0]?.ref;
  assert.ok(expansionRef, "fixture must offer an expansion ref");
  const emptyExpansion=expandEvidence(timelineBundle,{snapshot:tinySnapshot,events:timeline},[]);
  assert.deepEqual(emptyExpansion.availableRefs,timelineBundle.availableRefs);
  assert.equal(emptyExpansion.accounting.manifestRefsOmitted,timelineBundle.accounting.manifestRefsOmitted);
  const expandedBundle=expandEvidence(timelineBundle,{snapshot:tinySnapshot,events:timeline},[expansionRef]);
  assert.ok(expandedBundle.events.some(event=>event.ref===expansionRef), "expansion supplies requested evidence");
  assert.deepEqual(expandedBundle.events.map(event=>event.ref),timeline.filter(event=>expandedBundle.events.some(supplied=>supplied.ref===event.ref)).map(event=>event.ref));
  assert.throws(()=>expandEvidence(expandedBundle,{snapshot:tinySnapshot,events:timeline},[expansionRef]),/Only one/);
  assert.throws(()=>expandEvidence(timelineBundle,{snapshot:tinySnapshot,events:timeline},[expansionRef,expansionRef]),/duplicate/i);
  const knownButUnoffered=timeline.find(event=>!timelineBundle.availableRefs.some(item=>item.ref===event.ref)&&!timelineBundle.events.some(item=>item.ref===event.ref));
  assert.ok(knownButUnoffered,"fixture must include a known but unoffered source ref");
  assert.throws(()=>expandEvidence(timelineBundle,{snapshot:tinySnapshot,events:timeline},[knownButUnoffered.ref]),/not offered/i);
  assert.throws(()=>expandEvidence(timelineBundle,{snapshot:{...tinySnapshot,sourceId:"foreign"},events:timeline},[expansionRef]),/Foreign/);
  const framingEvents=[sample("req-framing","user","R".repeat(5_000)),sample("giant-ref","assistant","G".repeat(20_000)),sample("short-ref","assistant","short"),sample("outcome-framing","assistant","O".repeat(5_000))];
  const framingBundle=selectEvidence(tinySnapshot,framingEvents,{budget:10_000});
  const framingRefs=["short-ref","giant-ref"].filter(ref=>framingBundle.availableRefs.some(item=>item.ref===ref));
  assert.equal(framingRefs.length,2,"both omitted events should be offered");
  const framingExpanded=expandEvidence(framingBundle,{snapshot:tinySnapshot,events:framingEvents},framingRefs);
  assert.ok(Buffer.byteLength(JSON.stringify(framingExpanded.events))<=24_000);
  assert.equal(framingExpanded.accounting.evidenceBytes,Buffer.byteLength(JSON.stringify(framingExpanded.events)));
  assert.ok(Buffer.byteLength(JSON.stringify(framingExpanded.events.filter(event=>framingRefs.includes(event.ref))))<=12_000);
  assert.ok(framingExpanded.events.find(event=>event.ref==="giant-ref").truncated);
  assert.equal(framingExpanded.events.find(event=>event.ref==="short-ref").text,"short","each requested record receives space before the giant excerpt");
  const framingExpandedReverse=expandEvidence(framingBundle,{snapshot:tinySnapshot,events:framingEvents},[...framingRefs].reverse());
  assert.equal(JSON.stringify(framingExpandedReverse),JSON.stringify(framingExpanded),"complete serialized expansion bundle must not depend on requested ref order");
  const outcomeSource=[sample("only-request","user","task"),{...sample("late-outcome","assistant","complete"),oversizedMetadata:"M".repeat(2_000)}];
  const warningSnapshot={...tinySnapshot,warnings:["source warning retained"]};
  const naturallyLimited=selectEvidence(warningSnapshot,outcomeSource,{budget:300});
  assert.ok(naturallyLimited.warnings.some(warning=>warning.includes("Final outcome unavailable")));
  assert.ok(naturallyLimited.availableRefs.some(ref=>ref.ref==="late-outcome"));
  const missingOutcomeBundle={...naturallyLimited};
  const outcomeExpanded=expandEvidence(missingOutcomeBundle,{snapshot:warningSnapshot,events:outcomeSource},["late-outcome"]);
  assert.ok(outcomeExpanded.events.some(event=>event.ref==="late-outcome"));
  assert.ok(!outcomeExpanded.warnings.some(warning=>warning.includes("Final outcome unavailable")));
  assert.equal(outcomeExpanded.omittedEventCount,0);
  assert.ok(outcomeExpanded.warnings.includes("source warning retained"));
  assert.equal(outcomeExpanded.accounting.warningBytes,Buffer.byteLength(JSON.stringify(outcomeExpanded.warnings)));
  const frozenPath = join(temp, "frozen-prefix.jsonl");
  writeFileSync(frozenPath, [header, ...base].map(JSON.stringify).join("\n") + "\n");
  const frozenEvidence = await extractJsonl(frozenPath);
  assert.deepEqual((await verifyJsonlSnapshot(frozenEvidence.snapshot)).events.map((event) => event.ref), frozenEvidence.events.map((event) => event.ref));
  const locatorPath=join(temp,"locator-shift.jsonl");
  const locatorLines=[JSON.stringify(header),"",JSON.stringify(message("loc-u",null,"user","same source")),JSON.stringify(message("loc-a","loc-u","assistant",[{type:"text",text:"same outcome"}]))];
  writeFileSync(locatorPath,locatorLines.join("\n"));
  const locatorSnapshot=await extractJsonl(locatorPath);
  writeFileSync(locatorPath,[locatorLines[0],locatorLines[2],"",locatorLines[3]].join("\n"));
  assert.equal((await extractJsonl(locatorPath,{cutoffBytes:locatorSnapshot.snapshot.cutoff.byteLength})).snapshot.fingerprint,locatorSnapshot.snapshot.fingerprint);
  await assert.rejects(verifyJsonlSnapshot(locatorSnapshot.snapshot),/physical evidence locators changed/i);
  const noNewlinePath=join(temp,"no-newline.jsonl");
  writeFileSync(noNewlinePath,JSON.stringify(header)+"\n"+JSON.stringify(base[0]));
  const noNewline=await extractJsonl(noNewlinePath);
  assert.deepEqual((await verifyJsonlSnapshot(noNewline.snapshot)).events.map(event=>event.ref),noNewline.events.map(event=>event.ref));
  const emptyPath=join(temp,"verify-empty.jsonl"); writeFileSync(emptyPath,"");
  const emptyDisk=await extractJsonl(emptyPath);
  assert.deepEqual((await verifyJsonlSnapshot(emptyDisk.snapshot)).events,[]);
  appendFileSync(frozenPath, JSON.stringify(message("later", "conclusion", "user", "appended")) + "\n");
  assert.deepEqual((await verifyJsonlSnapshot(frozenEvidence.snapshot)).events.map((event) => event.ref), frozenEvidence.events.map((event) => event.ref));
  const alteredPath = join(temp, "altered-prefix.jsonl");
  writeFileSync(alteredPath, [header, ...base].map(JSON.stringify).join("\n") + "\n");
  const altered = await extractJsonl(alteredPath);
  writeFileSync(alteredPath, readFileSync(alteredPath, "utf8").replace("Fix the stale instructions", "Changed stale instructions"));
  await assert.rejects(verifyJsonlSnapshot(altered.snapshot), /changed|fresh snapshot/i);
  const truncatedPath = join(temp, "truncated-prefix.jsonl");
  writeFileSync(truncatedPath, [header, ...base].map(JSON.stringify).join("\n") + "\n");
  const truncated = await extractJsonl(truncatedPath);
  writeFileSync(truncatedPath, "{}");
  await assert.rejects(verifyJsonlSnapshot(truncated.snapshot), /truncated|fresh snapshot/i);
  await assert.rejects(verifyJsonlSnapshot({ ...frozen.snapshot, path: join(temp, "missing.jsonl") }), /unavailable|fresh snapshot/i);
  assert.ok(selectEvidence(tinySnapshot, [oversized], { budget: 1 }).insufficientEvidence);

  const selected = selectEvidence(current.snapshot, current.events, { budget: 12_000 });
  assert.ok(Buffer.byteLength(JSON.stringify(selected.events)) <= 12_000);
  assert.ok(selected.events.findIndex((event) => event.text?.includes("command not found")) < selected.events.findIndex((event) => event.text?.includes("worked")));
  assert.ok(selected.events.some((event) => event.text?.includes("Fix the stale instructions")));
  assert.deepEqual(selectEvidence(current.snapshot, current.events), selected);
  assert.throws(() => resolveEvidenceRefs(current.events, ["foreign-ref"]), /Unknown/);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("retro evidence checks passed");
