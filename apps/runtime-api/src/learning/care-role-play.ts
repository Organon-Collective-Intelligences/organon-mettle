import { sourcePackageSchema } from "@organon/experience-contracts";
import { demoSource } from "./source.ts";

export const careRolePlaySource = sourcePackageSchema.parse({
  ...demoSource,
  id: "care.roleplay.bed-transfer",
  title: "Getting out of bed: communication practice",
  practiceTopic: "bed-transfer",
  authorship: {
    ...demoSource.authorship,
    disclosure:
      "Original AI-assisted fictional practice cases. Professional review pending.",
  },
  media: {
    clip: "bed-transfer-intro",
    transcript:
      "Getting out of bed. Fictional communication practice. Worker: Good morning. Would you like to talk about getting up? Resident: I missed part of that. Could you ask again? What would you say next?",
  },
  variations: [
    {
      id: "hard-of-hearing",
      title: "The resident is hard of hearing",
      scene:
        "You are meeting Joan. She wants to understand what you are asking before deciding whether to get up.",
      opening:
        "Good morning. I heard you say my name, but I missed the rest. Could you ask again?",
      rolePlay: {
        objective:
          "Find out how Joan prefers to communicate and give her time to decide.",
        sourceBasis:
          "Illustrative source script: ask what helps the person feel comfortable and give them time to decide.",
        review: demoSource.review,
        entry: "opening",
        steps: [
          {
            id: "opening",
            branches: [
              {
                id: "ask-preference",
                cue: "Asks how Joan prefers to communicate or checks what she heard",
                reply:
                  "It helps when I can see your face. Could you tell me again what you came to ask?",
                next: "follow-up",
                feedback:
                  "You checked how Joan wanted to communicate. Try explaining the invitation in one short sentence and giving her time to answer.",
              },
              {
                id: "missed-preference",
                cue: "Repeats or moves ahead without checking, or gives an unrelated response",
                reply:
                  "I still haven't caught what you're asking. Could we pause for a moment?",
                next: "opening",
                feedback:
                  "Joan still needed clarification. Try asking how she would like you to communicate before repeating the invitation.",
              },
            ],
          },
          {
            id: "follow-up",
            branches: [
              {
                id: "preserve-choice",
                cue: "Explains briefly, checks understanding or gives Joan a real choice about timing",
                reply:
                  "I understand now. I'd like a little more time before I decide, please.",
                next: "follow-up",
                feedback:
                  "You gave Joan room to decide. In another attempt, try reflecting her preference back to her.",
              },
              {
                id: "needs-time",
                cue: "Assumes consent, rushes or gives another unrelated response",
                reply: "Could we slow down? I'd like to decide when I'm ready.",
                next: "follow-up",
                feedback:
                  "Joan asked for more time. Try pausing and inviting her to decide when she’s ready.",
              },
            ],
          },
        ],
      },
    },
    {
      id: "broken-arm",
      title: "The resident has a broken arm and the plan is unclear",
      scene:
        "Malcolm wants to get up. He has a broken arm and you cannot confirm the current plan in this fictional case. Practise the conversation before anything happens.",
      opening:
        "I'd like to get up. My arm is still in a sling. Can we do it the way we did before?",
      rolePlay: {
        objective:
          "Explain the uncertainty, preserve Malcolm’s choice and rehearse asking for authorised help.",
        sourceBasis:
          "Illustrative source script: when the current plan is unclear, ask the responsible supervisor before proceeding.",
        review: demoSource.review,
        entry: "opening",
        steps: [
          {
            id: "opening",
            branches: [
              {
                id: "check-plan",
                cue: "Pauses to check the current plan or seek authorised help",
                reply:
                  "All right. Who will you check with, and what should I expect while I wait?",
                next: "follow-up",
                feedback:
                  "You paused to check what applies today. Try telling Malcolm who you’ll ask and keeping him informed.",
              },
              {
                id: "assume-plan",
                cue: "Assumes the usual plan applies or gives an unrelated response",
                reply:
                  "I'm worried things may be different today. Could we check first?",
                next: "opening",
                feedback:
                  "Malcolm flagged a change. Try naming the uncertainty and explaining how you will get authorised guidance.",
              },
            ],
          },
          {
            id: "follow-up",
            branches: [
              {
                id: "explain-handoff",
                cue: "Explains the next conversation with a supervisor or acknowledges Malcolm's preferences while waiting",
                reply:
                  "Thank you for keeping me informed. I'd like you to tell me what you find out before we decide.",
                next: "follow-up",
                feedback:
                  "You kept Malcolm involved while seeking help. In another attempt, ask what matters to him while he waits.",
              },
              {
                id: "unclear-handoff",
                cue: "Leaves Malcolm unsure what happens next or gives another unrelated response",
                reply:
                  "I'm still unsure what will happen. Could you tell me who you plan to ask?",
                next: "follow-up",
                feedback:
                  "Malcolm needed a clearer explanation. Try saying who you’ll ask and when you’ll come back to him.",
              },
            ],
          },
        ],
      },
    },
  ],
});
