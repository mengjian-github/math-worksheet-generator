export const UI_STRINGS = {
  en: {
    "chrome.skip": "Skip to main content",
    "chrome.home": "home",
    "chrome.mainNav": "Main navigation",
    "chrome.mobileNav": "Mobile navigation",
    "chrome.openMenu": "Open menu",
    "chrome.closeMenu": "Close menu",
    "chrome.contact": "Contact",
    "chrome.footerTagline": "Fresh math practice, with answers, ready to print.",
    "chrome.builtWith": "Built with ShipSite",
    "home.figureAlt": "A child solving a printed addition and subtraction worksheet with pencils beside the page",
    "home.figureCaption": "A finished worksheet, ready for printing and practice.",
    "tool.operation": "Operation",
    "tool.grade": "Grade",
    "tool.difficulty": "Difficulty",
    "tool.count": "Questions",
    "tool.paper": "Paper",
    "tool.moreOptions": "More options",
    "tool.generate": "Generate worksheet",
    "tool.generating": "Generating…",
    "tool.retry": "Try again",
    "tool.showAnswers": "Show answer key",
    "tool.hideAnswers": "Hide answer key",
    "tool.print": "Print / Save PDF",
    "tool.copyShare": "Copy share link",
    "tool.newSet": "Make a fresh set",
    "tool.shareCopied": "Share link copied. It restores these settings and this exact set.",
    "tool.shareFailed": "Copy failed. Select the address in your browser to share this page.",
    "tool.ready": "Ready to generate",
    "tool.readyHint": "Unique problems and a matching answer key, ready in a moment.",
    "tool.progress": "Writing your worksheet…",
    "tool.progressHint": "Choosing unique problems and checking every answer.",
    "tool.result": "Your worksheet is ready",
    "tool.answerKey": "Answer key",
    "tool.error": "This set could not be generated. Try again.",
    "tool.errorReason": "generation_failed",
    "tool.uniqueHint": "Every problem is unique. Division divides exactly; subtraction stays at zero or above.",
    "tool.studentName": "Name",
    "tool.studentDate": "Date",
    "tool.directions": "Solve each problem. Show your working where it helps.",
    "tool.gradeKindergarten": "Kindergarten",
    "tool.gradeNumber": "Grade {n}",
    "tool.paperA4": "A4",
    "tool.paperLetter": "US Letter",
    "tool.difficultyEasy": "Easy",
    "tool.difficultyMedium": "Medium",
    "tool.difficultyHard": "Hard",
    "tool.operationMixed": "Mixed",
    "tool.operationAddition": "Addition",
    "tool.operationSubtraction": "Subtraction",
    "tool.operationMultiplication": "Multiplication",
    "tool.operationDivision": "Division",
    "tool.worksheetTitle": "Math Worksheet Generator",
    "tool.problemCount": "{count} questions",
    "tool.answerNumber": "Answer {n}",
    "tool.questionNumber": "Question {n}",
    "tool.blankAnswer": "Write your answer",
    "tool.sampleAnswersShow": "Show sample answers",
    "tool.sampleAnswersHide": "Hide sample answers",
    "tool.sampleAnswerKey": "Sample answer key",
    "tool.sampleVerifyHint": "A fixed example from the same generator — check any answer by hand. Sample sheets are not counted as real results.",
    "tool.feedbackInvite": "Did this sheet work for your class? Feedback is voluntary and goes through our contact form; nothing is published without your explicit permission.",
    "tool.feedbackLink": "Share feedback",
    "contact.name": "Your name",
    "contact.email": "Email for a reply",
    "contact.message": "How can we help?",
    "contact.send": "Send message",
    "contact.sending": "Sending…",
    "contact.sent": "Your message was stored. We will reply to the email you provided.",
    "contact.failed": "Your message was not sent. Check the fields and try again.",
    "pricing.billing": "Billing period",
    "pricing.monthly": "Monthly",
    "pricing.annual": "Annual"
  }
} as const;

export type Language = keyof typeof UI_STRINGS;
export type UiStrings = Record<keyof typeof UI_STRINGS.en, string>;

export function uiStringsFor(language: string): UiStrings {
  const normalized = language.toLowerCase().split("-")[0];
  return (UI_STRINGS[normalized as Language] ?? UI_STRINGS.en) as UiStrings;
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
}
