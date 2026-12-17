# Practice Box

Practice Box is a self-hosted quiz app for working through your own question banks, revisiting mistakes, and bookmarking questions. It includes a standalone offline edition and an optional Cloudflare Pages edition with accounts. The interface is currently in Simplified Chinese.

## What's new in V6

- **Review desk:** See today's review queue, guessed answers, corrected questions, and answer history. Incorrect answers enter the review queue automatically.
- **Mark a guess:** A correct answer is treated as mastered unless you flag it as a guess. A flag adds the question to your reinforcement queue without changing your score.
- **Cleaner feedback:** See your selection and the correct answer without opening a disclosure panel. Explanations remain below the answer cards.
- **Manual sync:** Self-hosted accounts can upload and retrieve review records. Practice never uploads answers automatically.

## Try it offline

1. Download or clone this repository, then open a terminal in its root.
2. Run `python3 build.py` (`py -3 build.py` on Windows).
3. Open `.build/demo.html` in your browser.

The offline edition needs no account, server, or network access. It includes six original sample questions. Progress and imported banks stay in that browser.

### Bring your own questions

Use [the JSON template](examples/question-bank.json) as a starting point. Keep the file UTF-8 encoded. In the offline app, click **导入题库 JSON** (Import question bank) and choose your file. A successful import adds a bank without overwriting an existing one. The template covers single choice, multiple choice, true/false, and self-assessed short answers.

## Self-host an account-enabled instance

Build the project, then deploy `.build/practice-box-pages.zip` to a **new** Cloudflare Pages project with a dedicated D1 database. Keep credentials in the platform's secret settings, not in Git. Test new accounts in an isolated preview environment before allowing others to register.

| Binding or variable | Purpose |
| --- | --- |
| `BOX_ACCOUNTS` | A dedicated D1 database binding. |
| `BOX_PEPPER` | A per-instance 32-byte secret, encoded as 64 hexadecimal characters. Do not change it on an existing instance without an account migration plan. |
| `BOX_TURNSTILE` | JSON with `hostname`, `sitekey`, and `secret` for your own site. Omit the protocol from the hostname. |
| `BOX_INVITE_SHA256` | SHA-256 hex digest of a strong, random registration invite code. |
| `BOX_ADMIN_USERNAME` | The username reserved for your instance administrator. |
| `BOX_ADMIN_BOOTSTRAP_SHA256` | SHA-256 hex digest of a separate, one-time administrator enrollment code. Remove after enrollment. |
| `BOX_ADMIN_TOTP_SECRET` | A unique Base32 secret for the administrator's authenticator app. |

The offline edition's JSON import is local-only. To publish a managed bank in the account-enabled edition, maintain the corresponding practice data and server-side answer manifest together. Keep question IDs stable after publishing.

## Build and test

Requires Python 3 and Node.js 24 or later for the test suite.

```sh
python3 build.py
node --check .build/worker.mjs
node tests/public-build.mjs
node tests/demo-import.mjs
node tests/admin-delete.mjs
node tests/review-v6.mjs
```

Tests use synthetic accounts and sample questions. Do not commit build outputs, .env files, credentials, exports, or live data.

## License

Project code is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies. Question banks and media you supply remain subject to their own terms.
