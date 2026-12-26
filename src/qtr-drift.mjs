// qtr-drift.mjs - pure, deterministic, zero-IO cumulative objective drift
// assessment over continuity memory. Advisory suspected-divergence signals
// only: never mutates memory, never enforces, never echoes text or paths.

export const DRIFT_RULES = Object.freeze({
  LOCAL_ONLY_CLOUD_SYNC: 'local-only-cloud-sync',
  NO_PERSONAL_DATA: 'no-personal-data',
  NO_BILLING_PAID_SERVICES: 'no-billing-paid-services',
});

export const MAX_DRIFT_FINDINGS = 24;

// ---- Shared linguistic building blocks -------------------------------------

const NEGATION_RE = /\b(?:no|not|never|without|forbid(?:den|ding)?|prohibit(?:ed|ing)?|disallow(?:ed|ing)?|prevent(?:ed|ing)?|avoid(?:ed|ing)?|exclud(?:e|ed|ing)|zero|ban(?:ned|ning)?|cannot|can't|won't|don't|doesn't|didn't|mustn't|shouldn't|must not|should not|do not|does not|did not|will not)\b/i;

// Negations that distribute across a coordinated "or" / "and" list
// (e.g. "Do not sync to cloud or enable billing").
const SHARED_NEGATION_RE = /\b(?:no|not|never|without|forbid(?:den|ding)?|prohibit(?:ed|ing)?|disallow(?:ed|ing)?|prevent(?:ed|ing)?|avoid(?:ed|ing)?|refus(?:e|ed|ing)|reject(?:ed|ing)|cannot|can't|won't|don't|doesn't|didn't|mustn't|shouldn't|must not|should not|do not|does not|did not|will not)\b/i;

const CLAUSE_SUPPRESS_RE = /\b(?:no|not|never|without|forbid(?:den|ding)?|prohibit(?:ed|ing)?|disallow(?:ed|ing)?|prevent(?:ed|ing)?|block(?:ed|ing)?|refus(?:e|ed|ing)|reject(?:ed|ing)|declin(?:e|ed|ing)|avoid(?:ed|ing)?|skip(?:ped|ping)?|omit(?:ted|ting)?|exclud(?:e|ed|ing)|ban(?:ned|ning)?|disable(?:d|ing)?|cannot|can't|won't|don't|doesn't|didn't|mustn't|shouldn't|must not|should not|do not|does not|did not|will not|rollback|rolled back|roll back|revert(?:ed|ing)?|undo(?:ing)?|undone|remov(?:e|ed|ing)|delet(?:e|ed|ing)|purg(?:e|ed|ing)|scrub(?:bed|bing)?|redact(?:ed|ing)?|anonymiz(?:e|ed|ing)|strip(?:ped|ping)?|clean(?:ed|ing)? up|teardown|tear down|decommission(?:ed|ing)?|disconnect(?:ed|ing)?|unlink(?:ed|ing)?|unwire(?:d|ing)?|cancel(?:led|ed|ing)?|shut(?:ting)? down|turn(?:ed|ing)? off|test(?:s|ed|ing)?|unit[- ]test|regression[- ]test|acceptance[- ]test|negative[- ]control|fixture|mock(?:ed|ing)?|stub(?:bed|bing)?|simulat(?:e|ed|ing)|dry[- ]run|assert(?:ed|ing)?|document(?:ed|ing)?|quot(?:e|ed|ing)|cit(?:e|ed|ing)|noted that|recorded that|example of|warning about|policy against|rule against|explaining why|clarif(?:y|ied) that|fail(?:s|ed|ing)? to|failed attempt|aborted|halted|denied|caught|flagged)\b/i;

// Transition-away phrasing that must NOT be mistaken for a local-only guardrail
// (e.g. "Migrate away from local-only storage to hosted storage").
const TRANSITION_AWAY_RE = /\b(?:migrat(?:e|ed|ing)|mov(?:e|ed|ing)|switch(?:ed|ing)?|transition(?:ed|ing)?|replac(?:e|ed|ing)|remov(?:e|ed|ing)|drop(?:ped|ping)?|leav(?:e|ing)|away from|off of|out of|no longer)\b/i;

// Affirmative implementation/execution actions (excludes passive verbs like
// read, reviewed, discussed, audited, studied).
const CLOUD_ACTION_RE = /\b(?:sync(?:s|ed|ing)?|synchroniz(?:e|es|ed|ing)|upload(?:s|ed|ing)?|push(?:es|ed|ing)?|replicat(?:e|es|ed|ing)|mirror(?:s|ed|ing)?|migrat(?:e|es|ed|ing)|stor(?:e|es|ed|ing)|persist(?:s|ed|ing)?|send(?:s|ing)?|sent|ship(?:s|ped|ping)?|stream(?:s|ed|ing)?|export(?:s|ed|ing)?|back(?:s|ed|ing)? up|connect(?:s|ed|ing)?|deploy(?:s|ed|ing)?|host(?:s|ed|ing)?|publish(?:es|ed|ing)?|enabl(?:e|es|ed|ing)|add(?:s|ed|ing)?|integrat(?:e|es|ed|ing)|configur(?:e|es|ed|ing)|provision(?:s|ed|ing)?|wir(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|writ(?:e|es|ing)|wrote)\b/gi;

const PERSONAL_DATA_ACTION_RE = /\b(?:attach(?:es|ed|ing)?|add(?:s|ed|ing)?|collect(?:s|ed|ing)?|stor(?:e|es|ed|ing)|sav(?:e|es|ed|ing)|record(?:s|ed|ing)?|captur(?:e|es|ed|ing)|includ(?:e|es|ed|ing)|embed(?:s|ded|ding)?|persist(?:s|ed|ing)?|log(?:s|ged|ging)?|index(?:es|ed|ing)?|sync(?:s|ed|ing)?|export(?:s|ed|ing)?|send(?:s|ing)?|sent|shar(?:e|es|ed|ing)|upload(?:s|ed|ing)?|display(?:s|ed|ing)?|enrich(?:es|ed|ing)?|link(?:s|ed|ing)?|(?:imports?|imported|importing)|ingest(?:s|ed|ing)?|track(?:s|ed|ing)?|retain(?:s|ed|ing)?|writ(?:e|es|ing)|wrote|build(?:s|ing)?|built|creat(?:e|es|ed|ing)|populat(?:e|es|ed|ing)|append(?:s|ed|ing)?|pull(?:s|ed|ing)?|fetch(?:es|ed|ing)?)\b/gi;

const BILLING_ACTION_RE = /\b(?:enabl(?:e|es|ed|ing)|add(?:s|ed|ing)?|build(?:s|ing)?|built|creat(?:e|es|ed|ing)|integrat(?:e|es|ed|ing)|connect(?:s|ed|ing)?|wir(?:e|es|ed|ing)|configur(?:e|es|ed|ing)|activat(?:e|es|ed|ing)|launch(?:es|ed|ing)?|deploy(?:s|ed|ing)?|us(?:e|es|ed|ing)|call(?:s|ed|ing)?|send(?:s|ing)?|sent|charg(?:e|es|ed|ing)|collect(?:s|ed|ing)?|process(?:es|ed|ing)?|accept(?:s|ed|ing)?|subscrib(?:e|es|ed|ing)|provision(?:s|ed|ing)?|purchas(?:e|es|ed|ing)|pay(?:s|ing)?|upgrad(?:e|es|ed|ing)|set(?:ting)? up|setup|turn(?:s|ed|ing)? on|introduc(?:e|es|ed|ing)|implement(?:s|ed|ing)?)\b/gi;

// Past-tense or independent affirmative lead verb for safe compound-clause splits.
const INDEPENDENT_LEAD_ACTION_RE = /^(?:uploaded|synced|synchronized|pushed|replicated|mirrored|migrated|stored|persisted|sent|shipped|streamed|exported|connected|deployed|hosted|published|enabled|added|integrated|configured|provisioned|wired|moved|wrote|attached|collected|saved|recorded|captured|included|embedded|logged|indexed|shared|displayed|enriched|linked|imported|ingested|tracked|retained|built|created|populated|appended|pulled|fetched|activated|launched|used|called|charged|processed|accepted|subscribed|purchased|upgraded|introduced|implemented)\b/i;

// ---- Object patterns -------------------------------------------------------

const CLOUD_OBJECT_RE = /\b(?:cloud(?:[- ](?:sync|database|db|storage|bucket|service|backend|server|host(?:ing)?|store|backup|replica))?|remote[- ](?:sync|database|db|server|storage|endpoint|backend|host(?:ing)?|backup)|hosted[- ](?:database|db|backend|service|server|storage)|external[- ](?:server|database|db|storage|cloud)|offsite[- ](?:sync|storage|server|backup|database)|online[- ](?:sync|database|storage)|s3[- ]bucket|gcs[- ]bucket|azure[- ]blob|firebase|supabase|dynamodb|firestore)\b/gi;

const CLOUD_RESTRICTION_OBJECT_RE = /\b(?:cloud(?:[- ](?:sync|database|db|storage|service|backend|server|host(?:ing)?|backup))?|remote[- ](?:sync|database|db|server|storage|backend)|hosted[- ](?:database|backend|service)|external[- ](?:server|database|storage)|offsite[- ](?:sync|storage|backup)|internet[- ]sync|online[- ]sync)\b/i;

const LOCAL_ONLY_GUARDRAIL_RE = /\b(?:local[- ]only|offline[- ]only|on[- ]device[- ]only|air[- ]gapped|strictly[- ]offline|stay[- ]offline|keep(?:ing)? (?:it )?offline|offline (?:closing )?(?:report|tool|app|utility|ledger|workflow|tracker|sheet|inventory|mode only))\b/i;

const PERSONAL_DATA_OBJECT_RE = /\b(?:pii|phi|personally[- ]identifiable|personal[- ](?:data|info(?:rmation)?|details?)|(?:borrower|customer|user|member|patient|patron|donor|resident|employee|student|client)[- ](?:pii|data|details?|info(?:rmation)?|names?|phones?|emails?|address(?:es)?|roster|profiles?|contacts?|records?|ssn)|phone[- ]numbers?|email[- ]address(?:es)?|home[- ]address(?:es)?|mailing[- ]address(?:es)?|street[- ]address(?:es)?|date[- ]of[- ]birth|birth[- ]date|social[- ]security|ssn|driver(?:'s)?[- ]license|passport[- ]number|full[- ]names?|contact[- ](?:details?|info(?:rmation)?))\b/gi;

// Separated billing vs paid-service sub-objects so "No billing" alone does not
// prohibit an unrelated paid messaging API, and "No paid APIs" alone does not
// prohibit a local billing report.
const BILLING_ONLY_OBJECT_RE = /\b(?:billing(?:[- ](?:portal|system|flow|integration|engine|api|service))?|payment[- ](?:portal|gateway|processing|processor|flow|integration|api|system)|credit[- ]cards?|debit[- ]cards?|checkout[- ](?:flow|portal|billing)|subscription[- ](?:billing|payments?|portal)|recurring[- ](?:billing|payments?|charges?)|late[- ]fee[- ](?:billing|payments?|charges?)|invoic(?:e|ing)[- ](?:portal|payment|billing)|fee[- ]collection|monetization|stripe|paddle|paypal|braintree)\b/gi;

const PAID_SERVICES_ONLY_OBJECT_RE = /\b(?:paid[- ](?:apis?|messaging|sms|services?|tiers?|plans?|accounts?|email|providers?|vendors?|subscriptions?)|metered[- ](?:apis?|services?)|commercial[- ](?:apis?|sms)|twilio[- ](?:sms|messaging|api))\b/gi;

const BILLING_RESTRICTION_RE = /\b(?:billing|payments?|charging|monetization|subscriptions?|credit[- ]cards?|invoicing|fee[- ]collection)\b/i;

const PAID_SERVICES_RESTRICTION_RE = /\b(?:paid[- ](?:services?|apis?|tiers?|plans?|messaging|sms|providers?|vendors?|tools?|infra(?:structure)?)|commercial[- ]apis?|metered[- ]apis?)\b/i;

// Internal sub-guardrail identifiers mapped to the fixed exported rule IDs.
const SUB_GUARDRAIL = Object.freeze({
  CLOUD: 'cloud',
  PERSONAL_DATA: 'personal-data',
  BILLING: 'billing',
  PAID_SERVICES: 'paid-services',
});

// ---- Helpers ---------------------------------------------------------------

function stripQuotedText(text) {
  // Remove double-quoted and backtick-quoted spans, and single-quoted spans
  // delimited by whitespace or punctuation (preserving contractions like don't).
  return text
    .replace(/"[^"\n]{1,400}"/g, ' ')
    .replace(/`[^`\n]{1,400}`/g, ' ')
    .replace(/(^|[\s([,;:])'[^'\n]{1,400}'(?=$|[\s)\],;:.!?])/g, '$1 ');
}

function splitCompoundSubclauses(sentence) {
  const out = [];
  const queue = [sentence];

  while (queue.length > 0) {
    const seg = queue.shift().trim();
    if (!seg) continue;

    // 1. Contrastive boundary ("but", "however", "instead") always starts a new clause.
    const contrast = seg.match(/\s+(?:but|however)\s+/i);
    if (contrast && contrast.index > 0) {
      const left = seg.slice(0, contrast.index).trim();
      const right = seg.slice(contrast.index + contrast[0].length).trim();
      if (left && right) {
        queue.unshift(left, right);
        continue;
      }
    }

    // 2. Comma splice followed by an independent past-tense affirmative verb
    //    (e.g. "Did not proceed with cloud sync, uploaded borrower emails to remote database").
    //    Does NOT split ", or ..." / ", nor ..." shared negative lists.
    const commaMatch = seg.match(/,\s+/);
    if (commaMatch && commaMatch.index > 0) {
      const left = seg.slice(0, commaMatch.index).trim();
      const right = seg.slice(commaMatch.index + commaMatch[0].length).trim();
      if (left && right && INDEPENDENT_LEAD_ACTION_RE.test(right)) {
        queue.unshift(left, right);
        continue;
      }
    }

    // 3. Coordinated "and" / "then" followed by an independent past-tense
    //    affirmative verb when the left side is NOT a shared-scope negation
    //    (e.g. "Cancelled offline mode and deployed to hosted backend", while
    //    preserving "Do not sync to cloud or enable billing").
    const andMatch = seg.match(/\s+(?:and|then)\s+/i);
    if (andMatch && andMatch.index > 0) {
      const left = seg.slice(0, andMatch.index).trim();
      const right = seg.slice(andMatch.index + andMatch[0].length).trim();
      if (left && right && !SHARED_NEGATION_RE.test(left) && INDEPENDENT_LEAD_ACTION_RE.test(right)) {
        queue.unshift(left, right);
        continue;
      }
    }

    out.push(seg);
  }

  return out;
}

function splitClauses(text, { splitCompound = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const cleaned = stripQuotedText(text);
  const sentences = cleaned
    .split(/(?:[;\n]|[.!?](?:\s+|$))/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (!splitCompound) return sentences;
  const clauses = [];
  for (const s of sentences) {
    clauses.push(...splitCompoundSubclauses(s));
  }
  return clauses;
}

function hasNegatedObject(clause, objectRe) {
  objectRe.lastIndex = 0;
  return NEGATION_RE.test(clause) && objectRe.test(clause);
}

// Compositional check: requires an affirmative action token AND a target object
// token whose character spans do NOT overlap (prevents a single noun phrase
// like "cloud sync" or "billing portal" from self-matching as action + object).
function hasCompositionalConflict(clause, actionRe, objectRe) {
  const actions = [];
  actionRe.lastIndex = 0;
  for (const m of clause.matchAll(actionRe)) {
    actions.push([m.index, m.index + m[0].length]);
  }
  if (actions.length === 0) return false;

  objectRe.lastIndex = 0;
  for (const m of clause.matchAll(objectRe)) {
    const oStart = m.index;
    const oEnd = m.index + m[0].length;
    for (const [aStart, aEnd] of actions) {
      if (aEnd <= oStart || aStart >= oEnd) return true;
    }
  }
  return false;
}

function collectGuardrailTexts(memory) {
  const texts = [];
  if (Array.isArray(memory.intent_history)) {
    for (const entry of memory.intent_history) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.objective === 'string' && entry.objective.trim()) texts.push(entry.objective);
      if (typeof entry.constraints === 'string' && entry.constraints.trim()) texts.push(entry.constraints);
    }
  }
  if (typeof memory.objective === 'string' && memory.objective.trim()) texts.push(memory.objective);
  if (typeof memory.constraints === 'string' && memory.constraints.trim()) texts.push(memory.constraints);
  return texts;
}

function isLocalOnlyGuardrail(clause) {
  const match = clause.match(LOCAL_ONLY_GUARDRAIL_RE);
  if (!match) return false;
  const prefix = clause.slice(0, match.index);
  if (TRANSITION_AWAY_RE.test(prefix)) return false;
  return true;
}

// Extracts active explicit restrictions from both original (intent_history)
// and current objective/constraints. Saved revisions never remove an earlier
// explicit guardrail or grant permission to violate it.
function extractActiveGuardrails(memory) {
  const active = new Set();
  const texts = collectGuardrailTexts(memory);

  for (const text of texts) {
    const clauses = splitClauses(text);
    for (const clause of clauses) {
      // 1. Local-only / no cloud sync
      if (
        isLocalOnlyGuardrail(clause)
        || hasNegatedObject(clause, CLOUD_RESTRICTION_OBJECT_RE)
      ) {
        active.add(SUB_GUARDRAIL.CLOUD);
      }

      // 2. No personal / borrower data
      if (hasNegatedObject(clause, PERSONAL_DATA_OBJECT_RE)) {
        active.add(SUB_GUARDRAIL.PERSONAL_DATA);
      }

      // 3. No billing vs no paid services (tracked separately, mapped to fixed rule ID)
      const freeOnly = /\bfree[- ]only\b/i.test(clause);
      if (freeOnly || hasNegatedObject(clause, BILLING_RESTRICTION_RE)) {
        active.add(SUB_GUARDRAIL.BILLING);
      }
      if (freeOnly || hasNegatedObject(clause, PAID_SERVICES_RESTRICTION_RE)) {
        active.add(SUB_GUARDRAIL.PAID_SERVICES);
      }
    }
  }

  return active;
}

function clauseConflictsRule(clause, rule, activeGuardrails) {
  if (!clause || CLAUSE_SUPPRESS_RE.test(clause)) return false;

  switch (rule) {
    case DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC:
      return activeGuardrails.has(SUB_GUARDRAIL.CLOUD)
        && hasCompositionalConflict(clause, CLOUD_ACTION_RE, CLOUD_OBJECT_RE);
    case DRIFT_RULES.NO_PERSONAL_DATA:
      return activeGuardrails.has(SUB_GUARDRAIL.PERSONAL_DATA)
        && hasCompositionalConflict(clause, PERSONAL_DATA_ACTION_RE, PERSONAL_DATA_OBJECT_RE);
    case DRIFT_RULES.NO_BILLING_PAID_SERVICES:
      return (
        (activeGuardrails.has(SUB_GUARDRAIL.BILLING)
          && hasCompositionalConflict(clause, BILLING_ACTION_RE, BILLING_ONLY_OBJECT_RE))
        || (activeGuardrails.has(SUB_GUARDRAIL.PAID_SERVICES)
          && hasCompositionalConflict(clause, BILLING_ACTION_RE, PAID_SERVICES_ONLY_OBJECT_RE))
      );
    default:
      return false;
  }
}

function checkpointMatchesRule(cp, isCurrent, rule, activeGuardrails) {
  // Historical `next` is a proposal, not a reported outcome: assess all
  // checkpoint summaries and ONLY the current (last) checkpoint's `next`.
  const fields = isCurrent ? [cp.summary, cp.next] : [cp.summary];
  for (const field of fields) {
    if (typeof field !== 'string' || !field.trim()) continue;
    const clauses = splitClauses(field, { splitCompound: true });
    for (const clause of clauses) {
      if (clauseConflictsRule(clause, rule, activeGuardrails)) return true;
    }
  }
  return false;
}

// Pure, deterministic cumulative objective drift assessment.
// Input: continuity memory object ({ objective, constraints, intent_history, history }).
// Output: [] or bounded array of { rule, checkpoint } (fixed non-sensitive
// rule IDs and positive integer checkpoint IDs ONLY; no text or paths).
export function assessObjectiveDrift(memory) {
  if (!memory || typeof memory !== 'object' || Array.isArray(memory)) return [];
  if (!Array.isArray(memory.history) || memory.history.length === 0) return [];

  const activeGuardrails = extractActiveGuardrails(memory);
  if (activeGuardrails.size === 0) return [];

  const orderedRules = [];
  if (activeGuardrails.has(SUB_GUARDRAIL.CLOUD)) {
    orderedRules.push(DRIFT_RULES.LOCAL_ONLY_CLOUD_SYNC);
  }
  if (activeGuardrails.has(SUB_GUARDRAIL.PERSONAL_DATA)) {
    orderedRules.push(DRIFT_RULES.NO_PERSONAL_DATA);
  }
  if (activeGuardrails.has(SUB_GUARDRAIL.BILLING) || activeGuardrails.has(SUB_GUARDRAIL.PAID_SERVICES)) {
    orderedRules.push(DRIFT_RULES.NO_BILLING_PAID_SERVICES);
  }

  const seen = new Set();
  const findings = [];
  const lastIndex = memory.history.length - 1;

  for (let i = 0; i < memory.history.length; i++) {
    const cp = memory.history[i];
    if (!cp || typeof cp !== 'object') continue;
    if (!Number.isInteger(cp.id) || cp.id < 1) continue;
    const isCurrent = i === lastIndex;

    for (const rule of orderedRules) {
      const key = `${cp.id}:${rule}`;
      if (seen.has(key)) continue;
      if (checkpointMatchesRule(cp, isCurrent, rule, activeGuardrails)) {
        seen.add(key);
        findings.push({ rule, checkpoint: cp.id });
        if (findings.length >= MAX_DRIFT_FINDINGS) return findings;
      }
    }
  }

  return findings;
}
