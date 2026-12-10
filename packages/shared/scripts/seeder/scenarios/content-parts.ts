import {
  createTrace,
  createObservation,
  createTracesCh,
  createObservationsCh,
  createEventsCh,
  ObservationRecordInsertType,
} from "../../../src/server";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { utcDayStartMs } from "./rng";
import {
  ScenarioContext,
  ScenarioDefinition,
  SeedError,
  SeedSummary,
} from "./types";
import { countRows, traceLink } from "./verify";

/**
 * One trace whose generations each carry a different chat content-part shape,
 * so the formatted (pretty) I/O view can be checked against all of them at
 * once. The headline case is a `{ type: "text", text: {...} }` part whose
 * `text` is a structured object (structured-output SDKs emit this) rather than
 * a string; the others pin existing string-based rendering.
 */

const STRUCTURED_TEXT = {
  summary:
    "Customer reports duplicate charges on invoice INV-20931 after upgrading from the Starter to the Pro plan mid-cycle.",
  actions: [
    {
      type: "refund",
      amount: 49,
      currency: "USD",
      reason: "Duplicate proration charge",
    },
    {
      type: "notify_customer",
      channel: "email",
      template: "billing_refund_confirmation",
    },
    { type: "tag_ticket", tags: ["billing", "proration", "resolved"] },
  ],
};

/**
 * The exact assistant message from the bug report (Vercel AI SDK on Azure
 * OpenAI Responses): a single `text` part whose `text` is the parsed
 * structured-output object, plus the part's `providerMetadata`.
 */
const REPORTED_OUTPUT = {
  role: "assistant",
  content: [
    {
      type: "text",
      text: {
        summary:
          "Application Pending has lasted 16 days; the family has not submitted the form. Lucas Taylor emailed Anjali on 1 Dec; his email to Suresh failed. Checklist reminders emailed Anjali on 4 and 5 Dec and Suresh on 6 Dec (failed). Lucas called the mother on 9 Dec; she said she would return the form this weekend. The 8 Dec tour has no recorded outcome. Lucas Taylor's 2 Dec note requests a meeting with the head of admissions; David Kim's 3 Dec note asks the family to complete a transport form.",
        actions: [
          {
            title: "Admissions meeting is not booked",
            description:
              "Lucas Taylor's note dated 2 Dec says the mother wants to meet the head of admissions before sending the form back; nothing is booked. Add an appointment for this meeting.",
            priority: "blocker",
            sources: ["note:n2"],
            action: {
              type: "add_appointment",
              label: "Add appointment",
              name: "Meet the head of admissions",
              instructions:
                "Lucas Taylor's note dated 2 Dec says the mother wants to meet the head of admissions before sending the form back. Arrange this meeting.",
            },
          },
          {
            title: "Emails to Suresh Nair failed",
            description:
              "Lucas Taylor's email to Suresh Nair on 1 Dec and the Checklist reminders email on 6 Dec failed because the address was not found. Check and correct the email address.",
            priority: "good_to_have",
            sources: ["email:e3", "email:e7"],
            action: {
              type: "add_checklist_item",
              label: "Create task: correct the email address",
              itemType: "staff_task",
              name: "Correct Suresh Nair's email address",
              instructions:
                "Lucas Taylor's email to Suresh Nair on 1 Dec and the Checklist reminders email on 6 Dec failed because the address was not found. Check and correct the email address.",
            },
          },
          {
            title: "Campus tour outcome is missing",
            description:
              "The campus tour was booked for 8 Dec and has no recorded outcome. Record whether it was attended or a no-show.",
            priority: "good_to_have",
            sources: ["appointment:ap1"],
            action: {
              type: "record_outcome",
              label: "Add outcome",
              appointmentId: "ap1",
            },
          },
        ],
      },
      providerMetadata: {
        azure: {
          itemId: "msg_0d28423b17359964006b1a7d3fcf9c87d1b40b44801e1d5740",
          phase: "final_answer",
        },
      },
    },
  ],
};

const admissionsSystemMessage = {
  role: "system",
  content:
    "You are an admissions assistant. Summarise the application's history and return a JSON object with a `summary` and a list of `actions` for staff.",
};
const admissionsRequest =
  "Review application APP-1182 (Nair family, Grade 3) and tell me what is blocking it.";

type ContentCase = {
  key: string;
  name: string;
  input: unknown;
  output: unknown;
};

const userMessage = (text: string) => ({ role: "user", content: text });
const systemMessage = {
  role: "system",
  content:
    "You are a billing support agent. Reply with a JSON object containing a `summary` and a list of `actions`.",
};
const ticket =
  "Hi, I upgraded to Pro last week and now I see two charges on invoice INV-20931. Can you fix this?";

const CASES: ContentCase[] = [
  {
    // The reported payload, verbatim.
    key: "reported-payload",
    name: "application-review",
    input: [admissionsSystemMessage, userMessage(admissionsRequest)],
    output: REPORTED_OUTPUT,
  },
  {
    // Reasoning models emit a reasoning part before the final answer; the
    // structured answer must still render as the message body.
    key: "reported-payload-reasoning",
    name: "application-review-with-reasoning",
    input: [admissionsSystemMessage, userMessage(admissionsRequest)],
    output: {
      ...REPORTED_OUTPUT,
      content: [
        {
          type: "reasoning",
          text: "Checked notes n1-n3, emails e1-e7 and appointment ap1. The form is still missing; one email address bounces and the tour has no outcome.",
        },
        ...REPORTED_OUTPUT.content,
      ],
    },
  },
  {
    // Structured answer next to a tool call: the answer must not be hidden
    // behind the passthrough JSON toggle.
    key: "reported-payload-tool-call",
    name: "application-review-with-tool-call",
    input: [admissionsSystemMessage, userMessage(admissionsRequest)],
    output: {
      ...REPORTED_OUTPUT,
      content: [
        ...REPORTED_OUTPUT.content,
        {
          type: "tool-call",
          toolCallId: "call_add_appointment_1",
          toolName: "add_appointment",
          input: {
            name: "Meet the head of admissions",
            applicationId: "APP-1182",
          },
        },
      ],
    },
  },
  {
    // The same shape without providerMetadata.
    key: "structured-text",
    name: "structured-text-output",
    input: [systemMessage, userMessage(ticket)],
    output: {
      role: "assistant",
      content: [{ type: "text", text: STRUCTURED_TEXT }],
    },
  },
  {
    key: "structured-text-input",
    name: "structured-text-input",
    input: [
      systemMessage,
      {
        role: "user",
        content: [
          { type: "text", text: "Previous triage result:" },
          { type: "input_text", text: STRUCTURED_TEXT },
        ],
      },
    ],
    output: {
      role: "assistant",
      content: "The refund was already issued; I will confirm by email.",
    },
  },
  {
    key: "string-text-parts",
    name: "string-text-parts",
    input: [systemMessage, userMessage(ticket)],
    output: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "**Summary:** duplicate proration charge on INV-20931.",
        },
        { type: "output_text", text: "- Refund $49\n- Email confirmation" },
      ],
    },
  },
  {
    key: "mixed-parts",
    name: "mixed-content-parts",
    input: [
      systemMessage,
      {
        role: "user",
        content: [
          { type: "text", text: "Here is a screenshot of the invoice." },
          {
            type: "image_url",
            image_url: {
              url: "https://static.langfuse.com/langfuse-dev/langfuse-logo.png",
            },
          },
        ],
      },
    ],
    output: {
      role: "assistant",
      content: [
        { type: "text", text: "I can see both charges on the invoice." },
        { type: "text", text: STRUCTURED_TEXT },
      ],
    },
  },
  {
    key: "edge-text-values",
    name: "edge-case-text-values",
    input: [systemMessage, userMessage(ticket)],
    output: {
      role: "assistant",
      content: [
        { type: "text", text: ["first line", "second line"] },
        { type: "text", text: 42 },
        { type: "text", text: true },
        { type: "text", text: "" },
        { type: "text", text: null },
        { type: "text", text: {} },
      ],
    },
  },
  {
    key: "plain-string",
    name: "plain-string-content",
    input: [systemMessage, userMessage(ticket)],
    output: {
      role: "assistant",
      content:
        "I refunded the duplicate **$49** charge and emailed you a confirmation.",
    },
  },
];

const run = async (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const withV4 = params["v4"] as boolean;
  const traceId = `${ctx.idPrefix}-trace`;
  const traceTimestamp = utcDayStartMs();

  const counts: Record<string, number> = {
    traces: 1,
    observations: CASES.length,
    scores: 0,
    events: withV4 ? CASES.length + 1 : 0,
  };

  if (ctx.dryRun) {
    return {
      scenario: "content-parts",
      target: "clickhouse",
      params,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceIds: [traceId],
      sessionIds: [],
      counts,
      verified: {},
      links: [traceLink(ctx, traceId, traceTimestamp)],
      dryRun: true,
      durationMs: Date.now() - startedAt,
    };
  }

  const head = CASES[0];
  const trace = createTrace({
    id: traceId,
    project_id: ctx.projectId,
    environment: ctx.environment,
    name: "billing-support-agent",
    timestamp: traceTimestamp,
    user_id: null,
    session_id: null,
    release: null,
    version: null,
    tags: ["content-parts"],
    public: false,
    bookmarked: false,
    metadata: { scenario: "content-parts", seed: String(ctx.seed) },
    input: JSON.stringify(head.input),
    output: JSON.stringify(head.output),
    created_at: Date.now(),
    updated_at: Date.now(),
    event_ts: Date.now(),
  });

  const observations: ObservationRecordInsertType[] = CASES.map((c, i) =>
    createObservation({
      id: `${ctx.idPrefix}-obs-${c.key}`,
      trace_id: traceId,
      project_id: ctx.projectId,
      environment: ctx.environment,
      type: "GENERATION",
      parent_observation_id: null,
      name: c.name,
      start_time: traceTimestamp + i * 2000,
      end_time: traceTimestamp + i * 2000 + 1500,
      completion_start_time: null,
      level: "DEFAULT",
      status_message: null,
      version: null,
      input: JSON.stringify(c.input),
      output: JSON.stringify(c.output),
      metadata: { case: c.key },
      provided_model_name: "gpt-4o-mini",
      internal_model_id: null,
      model_parameters: JSON.stringify({ temperature: 0 }),
      provided_usage_details: { input: 120, output: 60, total: 180 },
      usage_details: { input: 120, output: 60, total: 180 },
      provided_cost_details: {},
      cost_details: {},
      total_cost: 0,
      prompt_id: null,
      prompt_name: null,
      prompt_version: null,
      created_at: Date.now(),
      updated_at: Date.now(),
      event_ts: Date.now(),
    }),
  );
  const events = withV4
    ? [
        traceToEvent(trace),
        ...observations.map((obs) => observationToEvent(obs, trace)),
      ]
    : [];

  ctx.log(
    `writing 1 trace, ${observations.length} generations${withV4 ? `, ${events.length} events` : ""}`,
  );
  await createTracesCh([trace]);
  await createObservationsCh(observations);
  if (events.length > 0) await createEventsCh(events);

  // uniqExact(id): count() would see pre-merge ReplacingMergeTree duplicates
  // after re-runs with the same id prefix.
  const verified: Record<string, number> = {
    traces: await countRows(
      "traces",
      `project_id = {projectId: String} AND id = {traceId: String}`,
      { projectId: ctx.projectId, traceId },
      "uniqExact(id)",
    ),
    observations: await countRows(
      "observations",
      `project_id = {projectId: String} AND trace_id = {traceId: String}`,
      { projectId: ctx.projectId, traceId },
      "uniqExact(id)",
    ),
  };
  if (withV4) {
    verified.events = await countRows(
      "events_full",
      `project_id = {projectId: String} AND trace_id = {traceId: String}`,
      { projectId: ctx.projectId, traceId },
      "uniqExact(span_id)",
    );
  }

  for (const key of Object.keys(verified)) {
    if (verified[key] < counts[key]) {
      throw new SeedError(
        `Readback mismatch: expected ${counts[key]} ${key}, found ${verified[key]}`,
      );
    }
  }

  return {
    scenario: "content-parts",
    target: "clickhouse",
    params,
    projectId: ctx.projectId,
    environment: ctx.environment,
    traceIds: [traceId],
    sessionIds: [],
    counts,
    verified,
    links: [traceLink(ctx, traceId, traceTimestamp)],
    dryRun: false,
    durationMs: Date.now() - startedAt,
  };
};

export const contentPartsScenario: ScenarioDefinition = {
  name: "content-parts",
  description:
    "One trace with one generation per chat content-part shape: `text` parts whose `text` is a structured object (the reported Azure AI SDK payload alone, with reasoning and with a tool call; in input and output), string text parts, mixed text+image parts, non-string edge values, and plain string content — for checking the formatted I/O view.",
  supportsV4: true,
  flags: [
    {
      flag: "v4",
      type: "boolean",
      default: false,
      description: "also mirror the trace into v4 events_full/events_core",
    },
  ],
  run,
};
