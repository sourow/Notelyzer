# Zero to Launch entry checklist

**November 28, 2026 · Asia/Dhaka.** The owner reported that Idea to Unicorn accepted the preliminary entry. The separate Zero to Launch portal showed **Not applied**. This individual entry uses the education direction. Its exact challenge wording and builder declaration are still open. The product prompt is drafted in full. [Master Prompt](MASTER_PROMPT.md) · [Hackathon tracker](HACKATHON_PROGRESS.md)

## Rules and current decisions

| Item | Entry requirement or decision |
|---|---|
| Preliminary | Apply individually, select one challenge, declare the tools, then submit one Master Prompt for AI evaluation. The window is November 25, 2026 at 12:00 AM through December 1, 2026 at 11:59 PM, both GMT+6. |
| Prompt | Plan-mode preparation is allowed. Minimum 150 words, maximum 20,000 characters. After submission the only permitted inputs are simple approvals such as Approve, Continue, Yes, Deploy or Run. Additional development prompts violate the rule. |
| Final | Up to 100 finalists are invited to a synchronized, server-locked 60-minute build. The portal has not announced a start time. Submit the executed prompt, live app URL, public GitHub/repo URL, and Lovable/builder URL. Both rounds exclude video submissions. |
| Product | Build a fresh Notelyzer workspace outside `demo/`. The existing demo is evidence for document selection, ink and voice. The new student outcome is applying the principle from a marked step to a second problem. Automatic handwriting recognition and inline solutions stay in the post-sprint backlog. |

The event requirements above come from the Zero to Launch portal rulebook supplied by the entrant on November 28. The scorecard, video and prompt library from the earlier track are preserved as dated evidence. [Idea to Unicorn record](PRELIMINARY_SUBMISSION.md)

## Before submitting

- [ ] Copy the exact education challenge title and description from the portal. Check that the first paragraph of the prompt addresses its stated learner and outcome. Incorporate its exact title and relevant requirements before locking the text.
- [ ] Choose a permitted builder that can publish an HTTPS app, provide a publicly viewable builder project and connect a public source repository. Verify signed-out link access and support for server-side secrets, document rendering, and the intended voice provider. Enter the actual builder, host, repository integration, tutor/voice provider and any other required tools in the portal declaration. Name those same tools and the required configuration variable names in the opening of the prompt so it stands alone. Keep secret values out of both.
- [ ] Read the prompt in a blank context. Check that the sample, data rules, failure behavior, public pages, test inputs and build order are all present. A builder should be able to finish using approval actions alone.
- [ ] Count the final text after any edits. From the repository root, run `python -c "from pathlib import Path; s=Path('plan/MASTER_PROMPT.md').read_text(encoding='utf-8'); print(len(s.split()), 'words,', len(s), 'characters')"`. Verify the portal accepts the pasted text. Keep an exact copy of the submitted version for execution and the public `/prompt` page.
- [ ] Submit the individual application and the single Master Prompt before the deadline. Record the portal receipt and status here when available.

## Rubric and evidence

| Weight | What the builder must deliver | What a judge can verify |
|---|---|---|
| 60% · Prompt quality and product generation | Define the learner, evidence collector, tutor and practice checker, triggers, document knowledge base, bounded session memory, consent and provider handling. Give the builder role assignments, build order and failure tests. | The executed prompt stands alone. A judge can trace the selected line through the answer, hint and retry in the working product. |
| 20% · Usability and navigation | One-click sample, PDF or image upload, keyboard and touch selection, typed questions, interruptible voice, and a working practice loop. | In a signed-out phone-sized window, mark page 1 step 2, ask why the sign changed, follow the page reference, submit 34, receive a hint, and retry with 20. Denying mic access still permits typing. |
| 20% · Documentation and governance | Public role views, prompt, documentation, architecture, presentation, pitch deck, data handling, security, and audit. Use synthetic classroom data and redact learner content. | Follow the sample completion to its audit entry. Check that an unrelated personal upload leaves no content in the public classroom, then inspect the documented data flow and retention. |

## If invited to the final

| Sprint minute | Checkpoint |
|---|---|
| 0–10 | Open the clean builder project, execute the saved prompt, and get the navigable app and authored lesson online. |
| 10–35 | Complete the student walkthrough and personal upload path. Check typed answers, voice interruption, microphone denial, and the labeled prepared-sample path during a provider outage. |
| 35–50 | Connect the synthetic classroom and audit to exercise events. Publish the governance pages, presentation, deck and verbatim prompt. |
| 50–60 | Test in a signed-out window. Use only the permitted approval actions throughout the sprint. |

Final acceptance:

- [ ] Open and refresh each student entry point directly: `/`, `/app`, `/demo-user`. Complete a practice retry and follow the citation to the marked line.
- [ ] Open `/demo-admin`, `/admin`, and `/audit` without login. Trace the completed sample attempt. Confirm the admin views are read-only and show only shareable synthetic data.
- [ ] Open `/prompt`, `/docs`, `/presentation`, `/pitchdeck`, `/architecture`, `/data`, and `/security` without login. Verify that the prompt matches the submitted copy and each page describes the delivered build.
- [ ] Record and submit the executed prompt, live URL, public repository URL and builder project URL. Verify all links from a signed-out browser. Record actual test results and any provider limitation.
