# Case study: a maintenance copilot that has to prove what it says

## The problem

A technician stands next to a vibrating pump with a 60-page manual. A language model can find the right page faster, but
a wrong step in maintenance can injure someone. So this project asks a narrow question: what has to surround a model
before its answers and work orders are safe enough to put in front of a person?

It is a portfolio project, built with free tools and run on one computer. The users and equipment are made up.
The pump manual is real.

## What I decided

**Proof is checked by code.** The model must return a word-for-word quote with every citation. The code looks for that
quote on the page it names and drops the citation if it is not there. An answer with no proven source is not shown.
NestJS checks the quotes in work orders again, so it does not have to trust the agent.

**Approval is enforced outside the AI.** A supervisor approves, and never their own order. The API checks this and
database triggers check it again. The agent's tools can create, revise and read a draft; there is no tool to submit or
approve one. After a pause, the agent reads the decision from the API, so a false "approved" message has no effect.

**Safety rules that matter are code, not prompt.** The same prompt gave safe and unsafe drafts on different runs. One told
people to unlock the power in the middle of a repair. Now a draft that works on the equipment before the lockout, or
restores power during a repair, is refused. No draft is better than an unsafe one.

**Measure before adding parts.** Keyword search joined vector search because it raised the right page from 23 to 25 of 26
questions. Reading tables cell by cell raised table questions from 23 to 39 of 39 tries. A local reranker improved the
ranking but not the answers, so I left it out.

**Give each service only what it needs.** The AI service logs in to the database without access to users or work orders.
In Compose, only the web app's port is open, and only to this computer.

## What went wrong

Reading the drafts found faults that the scores had missed:

- Hands-on work with no lockout step. The lockout warnings are now always sent along, and the code checks the order.
- Packing steps in a mechanical-seal job. Forbidding it in the prompt failed in 2 of 6 drafts. Leaving out the passages
  about the other kind of seal worked.
- An oil change that never put the drain plug back, because the procedure continued on the next page.

## Limits

- **One manual, one pump.** Search gets harder with more manuals, and I have not measured that.
- **The test set is mine.** I wrote the questions and tuned the system on them, so the scores show that known cases still
  work. They do not predict results on new questions.
- **A quote proves the words, not the interpretation.** The page can be right and the conclusion wrong.
- **The lockout check knows a list of words.** A step phrased in another way could pass. A person must read every draft.
- **Revisions are the weakest part.** After a rejection, the new draft may cover a point only loosely.
- **It depends on a free model service.** When that is overloaded, answers slow down or fail with a message.
- **It is not ready for a real site.** No technician has used it, and there is no single sign-on, HTTPS or tested backup.

## What I would do next

Test it with several manuals and with questions written by someone else, then watch a technician use it. Those two results
would show more than any new feature.
