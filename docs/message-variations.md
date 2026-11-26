# Campaign message variations

Configure `GEMINI_API_KEY` on the backend only. `GEMINI_MODEL` defaults to
`gemini-3.5-flash-lite`; select a model with API access and quota in your project.
Playground access alone does not establish API quota. A local `.env` is not deployed
automatically; configure the same secret in the hosted backend before release.

Run `npm run check:gemini` explicitly to send one fictional appointment template
and check real API access. It prints only the source, failure category and count;
it does not touch contacts, campaigns, jobs or SMS devices. Unit tests mock Gemini.

The authenticated `POST /api/campaigns/variations` checks workspace membership.
Its input is `{workspaceId, message, regenerate?}`. Only the template is sent to
Gemini, never the selected contact list or personalized recipient data. Literal
personal information typed into the template would still be sent; use placeholders.
Google's free-tier data-use terms apply. The endpoint returns the original template,
up to two alternatives, `source` (`ai`/`basic`) and an optional fallback `reason`.

Generation uses a 12-second timeout, structured JSON and validation of literal
placeholders, numbers, URLs, times, dates and selected negation/temporal wording.
These checks cannot prove semantic equivalence: the review screen requires approval.
Sending revalidates the submitted original snapshot and all alternatives. An edit
or regeneration clears approval. More than 50 recipients triggers a suggestion;
the checkbox is optional and is also available for smaller campaigns.

The fallback has **89 bidirectional phrase pairs (178 replacement directions)**:
80 English pairs and 9 Filipino pairs. English matches are tried first in mixed-language
messages. The complete editable catalog is
[`src/utils/fallbackPhrases.ts`](../src/utils/fallbackPhrases.ts). It covers greetings,
thank-you closings, apologies, chat acknowledgements, follow-ups, questions,
polite requests, information/help introductions and Filipino requests/closings.
Examples include Please upload/Kindly upload, How can we help you/How can we assist you,
We apologize for the delay/We are sorry for the delay, and Thank you for your feedback/
Thanks for your feedback. Dates, deadlines, amounts and opt-out keywords are not synonyms.

Each candidate makes one small phrase edit. Opening phrases match only at the start;
other phrases require a sentence boundary, and closing phrases also require the end
of the message. Short acknowledgements must form a complete sentence ("You are welcome"
is not replaced in "You are welcome to cancel"). Quoted strings, URLs, email addresses
and placeholders are excluded.
Capitalization and Filipino politeness markers are preserved. This intentionally
does not rewrite arbitrary mid-sentence words or automatically translate languages.
Only two distinct valid alternatives are returned, even if many phrases match.
Fewer alternatives are returned if fewer safe matches are found. Semantic equivalence
and tone still require the user's review (for example, Kindly is more formal than Please).
Do not replace today with now, deadlines, negations, names or monetary details.

AI allowances are enforced per authenticated user account, across campaigns: 3/minute,
50/day, 1,000/month and one running request. Persistent account-scoped output caching
avoids repeated provider calls for 24 hours. Shared PostgreSQL reservations enforce
system-wide AI budgets before provider requests. See [rate limits](rate-limits.md)
for budgets, migration, deployment and fallback behavior.

The review screen edits and approves at most three total versions, including the
original. Draft previews are temporary; closing the review discards them. At send,
the backend randomly distributes versions with global and per-device usage differing
by at most one. It personalizes after assignment and stores the exact body in the
existing messages and jobs tables in the queue transaction. Gateway retries reuse
that body. A new retry campaign starts a new review. No schema migration is needed.

References reviewed for this implementation:
- [Gemini generateContent API](https://ai.google.dev/api/generate-content)
- [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)
- [Gemini data-use terms](https://ai.google.dev/gemini-api/terms)
- [Cambridge greetings](https://dictionary.cambridge.org/grammar/british-grammar/greetings)
- [Cambridge thank you / thanks](https://dictionary.cambridge.org/grammar/british-grammar/please-and-thank-you)
- [Cambridge kindly / please](https://dictionary.cambridge.org/dictionary/learner-english/kindly)
- [Cambridge inform / let someone know](https://dictionary.cambridge.org/thesaurus/inform)
- [Cambridge assistance / help](https://dictionary.cambridge.org/dictionary/english/assistance)
- [Cambridge further / more](https://dictionary.cambridge.org/dictionary/english/further)
- [Cambridge respond / reply](https://dictionary.cambridge.org/dictionary/english/respond)
- [Cambridge apologies](https://dictionaryblog.cambridge.org/2015/04/08/im-so-sorry-the-language-of-apologizing/)
- [Cambridge get back to someone](https://dictionary.cambridge.org/dictionary/english/get-back-to)
- [Diksiyonaryo puwede / maaari](https://diksiyonaryo.ph/word/puwede)
- [Diksiyonaryo salamat](https://diksiyonaryo.ph/word/salamat)
- [SMS encoding and segment limits](https://www.twilio.com/docs/glossary/what-sms-character-limit)
