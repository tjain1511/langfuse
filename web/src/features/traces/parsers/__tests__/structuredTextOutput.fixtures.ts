/**
 * An assistant message whose `text` content part holds the parsed
 * structured-output object instead of a string, verbatim from a Vercel AI SDK
 * call against Azure OpenAI Responses (`providerMetadata` included).
 */
export const structuredTextAssistantMessage = {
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

export const structuredTextAnswer =
  structuredTextAssistantMessage.content[0].text;
