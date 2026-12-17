# Workflow

## Delegated work

The main session defines the completion criteria and owns final verification. For work that benefits from delegation, use the role descriptions in [Agent Rules](agent-rules.md) and the handoff rules below.

## Codex Subagent Rule
- Claude Code agent definitions were ported to `.codex/agents/`. Also read `docs/codex/agent-additions.md` for constraints omitted from those condensed roles.
- Codex subagents do not automatically inherit those files. When delegating, the main session should read the relevant `.codex/agents/<agent>.md` file and include its role, scope, constraints, and completion report format in the subagent prompt.
- Delegate only bounded work with clear ownership. Keep MCP-dependent, secret-dependent, schema-risky, or coordination-heavy work in the main session.

## Orchestration Rule
- The main session acts as the coordinator for multi-step work.
- For large tasks, the main session should:
  - break the work into smaller tasks,
  - decide which agent should handle each task,
  - identify dependencies and parallel work,
  - collect results,
  - review whether each result is ready for the next step.

## Subagent Reporting Rule
- Every delegated implementation agent must finish with:

```text
- Changed files: <file list>
- Reason: <reason>
- Risks: <risks or confirmation needed>
- Suggested commit message: <commit message>
- Slack summary: [<agent name>] <one-line summary>
```

- Every delegated planning or review agent must include a final `Slack summary:` line.
- If the report does not include `Slack summary:`, ask the subagent to report again.
- When the task authorizes Slack delivery, the main session posts the accepted summaries.
- Intermediate summaries using `[agent-name]` are intended for `#dev-log`.
- Final consolidated summaries are intended for `#general`.

## Product to UI Flow

1. Product requirements are written first.
2. UI/UX draft is created from the approved requirements.
3. The requirements are reviewed again against the draft.
4. Frontend implementation starts from the reviewed draft.
5. QA reviews the result before completion.

## Penpot Rule

- Penpot-related work must start from a written UI spec.
- The main session handles MCP-dependent Penpot actions.
- Product review should happen before finalizing the draft.
- Agents should return structured inputs for Penpot work instead of assuming direct MCP access.

## Quality Gate

Each output must be reviewed as one of the following:

- Pass
- Revise
- Fail

### Review Criteria

- Does it satisfy the core request?
- Does it follow project rules?
- Can the next step start immediately from it?
- Are there any critical missing items or conflicts?
- If it is a text artifact, are there typos, naming errors, or grammar issues?

## Rework Policy

- `Revise`: improve and review again
- `Fail`: fix critical issues before retry
- If the same step fails twice, escalate to the user instead of looping indefinitely

## MCP Rule

- MCP-dependent work must be handled in the main session.
- Agents should return structured summaries, inputs, or instructions for MCP work.
- Agents should not assume direct access to Notion, Penpot, Slack, or other MCP tools.
