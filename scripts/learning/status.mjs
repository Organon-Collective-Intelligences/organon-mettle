// Run with pnpm learning:status so Node loads the same env files, in the
// same order, as the account service. Later private files override blanks.
// Deliberately print presence only. This command never contacts a model provider.
for (const [route, names] of Object.entries({
  "Mistral Europe": ["LEARNING_MISTRAL_MODEL", "LEARNING_MISTRAL_API_KEY"],
  "OpenAI standard API": ["LEARNING_OPENAI_MODEL", "LEARNING_OPENAI_API_KEY"],
  "Private endpoint": [
    "LEARNING_PRIVATE_MODEL",
    "LEARNING_PRIVATE_BASE_URL",
    "LEARNING_PRIVATE_REGION",
  ],
})) {
  console.log(
    `${route}: ${names.every((name) => Boolean(process.env[name]?.trim())) ? "configured (live access not verified)" : "not configured"}`,
  );
}
console.log("Reference mode: available without an API key");
