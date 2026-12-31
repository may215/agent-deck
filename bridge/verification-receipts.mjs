// Automatic verification receipts extracted from session/tool output.
// Original implementation (Node 20+, zero deps) inspired by the receipt pattern
// in sdairs/agy-opencode-workers (MIT). Verified-done is derived from parsed
// output + exit codes, never from the agent's own summary claim.

const VERIFY_CMD_RE = /\b(?:node\s+--test|npm\s+(?:test|run\s+(?:test|lint|typecheck|build|check))|pnpm\s+(?:test|run\s+(?:test|lint|typecheck|build|check))|yarn\s+(?:test|lint|typecheck|build|check)|bun\s+test|npx\s+(?:tsc|eslint|vitest|jest)|tsc|eslint|vitest|jest|make\s+(?:test|check|lint))\b/i;

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}/gi,
  /\b(?:api[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
];

function redact(value) {
  let out = String(value ?? '');
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function short(value, max = 200) {
  const clean = redact(value).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

export function isVerificationCommand(command) {
  return typeof command === 'string' && VERIFY_CMD_RE.test(command.trim());
}

export function classifyVerificationCommand(command) {
  const c = String(command || '').toLowerCase();
  if (/\b(?:test|vitest|jest)\b/.test(c)) return 'test';
  if (/\b(?:lint|eslint)\b/.test(c)) return 'lint';
  if (/\b(?:typecheck|tsc)\b/.test(c)) return 'typecheck';
  if (/\bbuild\b/.test(c)) return 'build';
  return 'check';
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && typeof item.text === 'string') return item.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    for (const key of ['output', 'stdout', 'text', 'message']) {
      if (typeof content[key] === 'string') return content[key];
    }
  }
  return '';
}

function messageList(messages) {
  const list = messages?.data ?? messages ?? [];
  return Array.isArray(list) ? list : [];
}

function extractToolCalls(messages) {
  const calls = [];
  for (const message of messageList(messages)) {
    const parts = message?.parts ?? message?.content ?? [];
    for (const part of Array.isArray(parts) ? parts : []) {
      if (!part || typeof part !== 'object') continue;
      const isToolPart = typeof part.type === 'string' && part.type.startsWith('tool');
      if (!isToolPart && !part.state && !part.tool && !part.toolName) continue;
      const state = part.state && typeof part.state === 'object' ? part.state : {};
      const inv = part.toolInvocation && typeof part.toolInvocation === 'object' ? part.toolInvocation : {};
      const tool = String(part.tool ?? part.toolName ?? state.tool ?? inv.toolName ?? part.name ?? '').toLowerCase();
      const input = state.input ?? part.input ?? part.args ?? inv.args ?? part.arguments ?? {};
      const command = typeof input === 'string'
        ? input
        : (input && typeof input === 'object' ? (input.command ?? input.cmd ?? input.script ?? '') : (part.command ?? ''));
      if (typeof command !== 'string' || !command.trim()) continue;
      if (tool && !['bash', 'shell', 'exec', 'command', 'terminal', 'run', 'sh'].includes(tool)) {
        // Allow unknown/empty tool only when the part clearly exposes input.command.
        if (part.type !== 'tool' && !state.input && !part.input) continue;
      }
      const metadata = state.metadata && typeof state.metadata === 'object'
        ? state.metadata
        : (part.metadata && typeof part.metadata === 'object' ? part.metadata : {});
      const output = contentToText(
        state.output ?? part.output ?? part.result ?? state.content ?? part.content ?? inv.result ?? ''
      );
      const errorText = contentToText(state.error ?? part.error ?? '');
      const status = String(state.status ?? part.status ?? '').toLowerCase();
      let failed = status === 'error' || status === 'failed' || status === 'failure'
        || part.isError === true || part.is_error === true || Boolean(errorText);
      let exitCode = null;
      for (const key of ['exitCode', 'exit_code', 'exit', 'code']) {
        const v = metadata[key] ?? part[key];
        if (typeof v === 'number' && Number.isFinite(v)) { exitCode = v; break; }
      }
      if (exitCode === null) {
        const m = /exit(?:ed with)?\s+(?:code|status)\s+(-?\d+)/i.exec(`${output}\n${errorText}`);
        if (m) exitCode = Number(m[1]);
      }
      if (exitCode === null) exitCode = failed ? 1 : 0;
      if (exitCode !== 0) failed = true;
      const callId = String(part.callID ?? part.callId ?? part.id ?? state.id ?? '');
      calls.push({
        id: callId || null,
        tool: tool || 'shell',
        command,
        output: `${output}${errorText ? `\n${errorText}` : ''}`,
        failed,
        exitCode,
      });
    }
  }
  return calls;
}

function toCount(value) {
  if (value === null || value === undefined) return null;
  const n = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

// Parses test counts from common Node/tool outputs. Returns nulls when the
// output has no counts (never invents a number).
export function parseTestCounts(text) {
  const raw = String(text ?? '');
  const out = { passed: null, failed: null, total: null };
  // Jest: "Tests:       1 failed, 11 passed, 12 total"
  let m = /Tests:\s*([^\r\n]+)/i.exec(raw);
  if (m) {
    const line = m[1];
    const failed = /(\d[\d,]*)\s+failed/i.exec(line);
    const passed = /(\d[\d,]*)\s+passed/i.exec(line);
    const total = /(\d[\d,]*)\s+total/i.exec(line);
    if (failed || passed || total) {
      out.failed = toCount(failed?.[1]);
      out.passed = toCount(passed?.[1]);
      out.total = toCount(total?.[1]);
    }
  }
  // Vitest: "Tests  1 failed | 11 passed (12)"
  if (out.passed === null && out.failed === null) {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!/^\s*Tests\b/.test(line)) continue;
      const failed = /(\d[\d,]*)\s+failed/i.exec(line);
      const passed = /(\d[\d,]*)\s+passed/i.exec(line);
      const total = /\((\d[\d,]*)\)/.exec(line);
      if (failed || passed || total) {
        out.failed = toCount(failed?.[1]);
        out.passed = toCount(passed?.[1]);
        out.total = toCount(total?.[1]);
        break;
      }
    }
  }
  // Node --test spec reporter / TAP: "ℹ tests 12", "ℹ pass 11", "ℹ fail 1", "# tests 12"
  if (out.passed === null && out.failed === null) {
    const pickLast = (label) => {
      const re = new RegExp(`(?:^|[\\s#ℹi])${label}\\s+(\\d[\\d,]*)\\s*$`, 'gim');
      let last = null;
      let hit;
      while ((hit = re.exec(raw)) !== null) last = toCount(hit[1]);
      return last;
    };
    const tests = pickLast('tests');
    const pass = pickLast('pass');
    const fail = pickLast('fail');
    if (tests !== null || pass !== null || fail !== null) {
      out.total = tests;
      out.passed = pass;
      out.failed = fail;
    }
  }
  // Mocha / generic: "12 passing", "1 failing"
  if (out.passed === null && out.failed === null) {
    const passing = /(\d[\d,]*)\s+passing\b/i.exec(raw);
    const failing = /(\d[\d,]*)\s+failing\b/i.exec(raw);
    if (passing || failing) {
      out.passed = toCount(passing?.[1]);
      out.failed = toCount(failing?.[1]);
    }
  }
  // Ratio: "12/12 passed"
  if (out.passed === null && out.failed === null) {
    const ratio = /(\d[\d,]*)\s*\/\s*(\d[\d,]*)\s*(?:passed|passing|pass)\b/i.exec(raw);
    if (ratio) {
      out.passed = toCount(ratio[1]);
      out.total = toCount(ratio[2]);
    }
  }
  if (out.total === null && out.passed !== null && out.failed !== null) out.total = out.passed + out.failed;
  if (out.passed === null && out.total !== null && out.failed !== null && out.total >= out.failed) {
    out.passed = out.total - out.failed;
  }
  if (out.failed === null && out.total !== null && out.passed !== null && out.total >= out.passed) {
    out.failed = out.total - out.passed;
  }
  if (out.failed === null && out.passed !== null && out.total === null) out.failed = 0;
  if (out.passed === null && out.failed !== null && out.total === null) out.passed = 0;
  return out;
}

export function extractVerificationReceipts(messages, { filters = {}, at = null, maxReceipts = 12 } = {}) {
  const receipts = [];
  const calls = extractToolCalls(messages);
  for (const call of calls) {
    if (!isVerificationCommand(call.command)) continue;
    const kind = classifyVerificationCommand(call.command);
    const counts = kind === 'test' ? parseTestCounts(call.output) : { passed: null, failed: null, total: null };
    const ok = !call.failed && call.exitCode === 0 && !(counts.failed !== null && counts.failed > 0)
      && !(counts.passed !== null && counts.total !== null && counts.passed < counts.total);
    const maxTail = Math.min(600, Number(filters.maxVerificationTailChars) || 600);
    receipts.push({
      kind,
      command: short(call.command, 160),
      ok,
      exit_code: call.exitCode,
      passed: counts.passed,
      failed: counts.failed,
      total: counts.total,
      output_tail: ok ? '' : short(call.output, maxTail),
      at: at ? String(at) : null,
    });
    if (receipts.length > maxReceipts) receipts.shift();
  }
  return receipts;
}

export function summarizeVerificationReceipts(receipts) {
  const list = Array.isArray(receipts)
    ? receipts.filter((r) => r && typeof r === 'object' && typeof r.command === 'string')
    : [];
  if (list.length === 0) {
    return {
      status: 'unverified',
      ok: null,
      verified: false,
      receipts_count: 0,
      passed_receipts: 0,
      failed_receipts: 0,
      passed: null,
      failed: null,
      total: null,
      evidence: null,
    };
  }
  const failedReceipts = list.filter((r) => r.ok !== true).length;
  const passedReceipts = list.length - failedReceipts;
  let passed = 0;
  let failed = 0;
  let total = 0;
  let hasCounts = false;
  for (const r of list) {
    if (typeof r.passed === 'number') { passed += r.passed; hasCounts = true; }
    if (typeof r.failed === 'number') { failed += r.failed; hasCounts = true; }
    if (typeof r.total === 'number') { total += r.total; hasCounts = true; }
  }
  const contradiction = hasCounts && passed < total && failed === 0 && list.some((r) => typeof r.total === 'number' && r.total > 0);
  const ok = failedReceipts === 0 && failed === 0 && !contradiction;
  const last = list[list.length - 1];
  const label = `${last.kind}: ${last.command}`;
  const countText = hasCounts ? ` (${passed}/${total} passed, ${failed} failed)` : '';
  const evidence = ok
    ? short(`${label} exit ${last.exit_code}${countText}`, 240)
    : short(`failed: ${label} exit ${last.exit_code}${countText}`, 240);
  return {
    status: ok ? 'verified' : 'failed',
    ok,
    verified: ok,
    receipts_count: list.length,
    passed_receipts: passedReceipts,
    failed_receipts: failedReceipts,
    passed: hasCounts ? passed : null,
    failed: hasCounts ? failed : null,
    total: hasCounts ? total : null,
    evidence: evidence || null,
  };
}

export { short as shortVerificationText };
