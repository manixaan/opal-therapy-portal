# Waitlist test fixtures

Every file here is **invented** test data: no real person, mailbox, referral or
correspondence. Every address uses the reserved `example.test` domain.

| File | What it exercises |
|---|---|
| `fabricated-enquiry.eml` | A quoted-printable `text/plain` part, a `text/html` part with a script and a remote image (both must never reach a viewer), and one PDF attachment. |
| `fabricated-referral-with-attachments.eml` | Import prefill from headers (sender "Sample Referrer", date 2026-11-10, Message-ID `<fixture-0002@example.test>`), and extraction of its attachments: the PDF and the Word file below (the Word file's name uses RFC 2231 encoding) plus `not-allowed.exe`, which must be skipped. |
| `fabricated-intake-form.pdf` | A one-page PDF ("FABRICATED FIXTURE") for type detection and quick view. |
| `fabricated-supporting-letter.docx` | A minimal Word document for type detection and quick view. |
| `fabricated-image.png` | An 8×8 PNG for type detection and the image viewer. |

Never replace or add to these with real or downloaded emails or files.
