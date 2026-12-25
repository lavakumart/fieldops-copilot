'use client';

import Link from 'next/link';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { ApiError, ask, draftWorkOrder } from '@/lib/api';
import type { Citation } from '@/lib/events';
import { AnswerText, Marker } from './answer-text';
import type { PageProps } from './signed-in';

const EQUIPMENT = 'P-101'; // there is no equipment choice in the chat yet

type Turn = {
  question: string;
  /** Unchecked while status is "writing"; replaced by the checked answer when "done". */
  answer: string;
  citations: Citation[];
  covered: boolean;
  status: 'writing' | 'done' | 'failed';
  error?: string;
  draft?: { status: 'writing' } | { status: 'saved'; id: string } | { status: 'none'; message: string };
};

export function Chat({ session, onExpired }: PageProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [source, setSource] = useState<Citation | null>(null);
  const request = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  // Also while a draft is written, because its result belongs to the last question.
  const busy = turns.at(-1)?.status === 'writing' || turns.at(-1)?.draft?.status === 'writing';

  useEffect(() => () => request.current?.abort(), []);
  // Show the new question at the top, so the answer is read from its start: safety warnings come first.
  useEffect(() => {
    if (turns.length > 1) [...thread.current!.querySelectorAll('.question')].at(-1)?.scrollIntoView();
  }, [turns.length]);

  const update = (change: (turn: Turn) => Partial<Turn>) =>
    setTurns((all) => all.map((turn, i) => (i === all.length - 1 ? { ...turn, ...change(turn) } : turn)));

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const question = String(new FormData(target).get('question')).trim();
    if (!question || busy) return;
    target.reset();
    setSource(null);
    setTurns((all) => [...all, { question, answer: '', citations: [], covered: true, status: 'writing' }]);

    const controller = new AbortController();
    request.current = controller;
    try {
      let finished = false;
      for await (const { event: name, data } of ask(question, session.token, controller.signal)) {
        if (name === 'delta') update((turn) => ({ answer: turn.answer + data.text }));
        if (name === 'reset') update(() => ({ answer: '' }));
        if (name === 'error') throw new ApiError(data.message);
        if (name === 'result') {
          finished = true;
          update(() => ({ ...data, status: 'done' }));
          setSource(data.citations[0] ?? null);
        }
      }
      if (!finished) throw new ApiError('The answer was interrupted. Try again.');
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) return onExpired();
      const input = target.elements.namedItem('question') as HTMLInputElement;
      if (!input.value) input.value = question; // ready to send again
      // Unchecked text must not stay on screen as if it were an answer.
      update(() => ({
        answer: '',
        status: 'failed',
        error: e instanceof ApiError ? e.message : 'Something went wrong. Try again.',
      }));
    }
  }

  const last = turns.at(-1);
  const canDraft = session.role === 'technician' && last?.status === 'done' && last.covered;

  async function draft() {
    if (!last) return;
    update(() => ({ draft: { status: 'writing' } }));
    try {
      const { workOrder, message } = await draftWorkOrder(EQUIPMENT, last.question, session.token);
      update(() => ({
        draft: workOrder
          ? { status: 'saved', id: workOrder.id }
          : { status: 'none', message: message ?? 'The copilot made no draft.' },
      }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onExpired();
      update(() => ({
        draft: { status: 'none', message: e instanceof ApiError ? e.message : 'Something went wrong. Try again.' },
      }));
    }
  }

  return (
    <main className="main">
      <h1>Pump {EQUIPMENT}</h1>
      <div className="columns">
        <div className="thread" ref={thread}>
          {turns.length === 0 && (
            <section className="card">
              <h2>Copilot</h2>
              <p>Ask about the pump manual. Each answer shows the page it comes from.</p>
              <p>Check safety steps against the manual before you act.</p>
            </section>
          )}
          {turns.map((turn, i) => (
            <TurnCards key={i} turn={turn} role={session.role} source={source} onSelect={setSource} />
          ))}
          {last?.draft?.status === 'saved' ? (
            <p role="status">
              Draft saved. <Link href={`/work-orders/${last.draft.id}`}>Check and submit work order {last.draft.id}</Link>
            </p>
          ) : (
            last && session.role === 'technician' && (
              <button className="button" disabled={!canDraft || busy} onClick={draft}>Draft work order</button>
            )
          )}
          {last?.draft?.status === 'writing' && (
            <p className="status" role="status">The copilot is writing a draft from the manual. This can take a minute…</p>
          )}
          {last?.draft?.status === 'none' && <p className="error" role="alert">{last.draft.message}</p>}
          <form onSubmit={submit}>
            <label className="field">
              Ask a question
              <input name="question" placeholder="Type here…" maxLength={1000} autoComplete="off" enterKeyHint="send" autoFocus />
            </label>
          </form>
        </div>
        {source && (
          <section className="card source" aria-label="Source">
            <h2>Source [{source.number}]</h2>
            <p>{source.file}, PDF page {source.page}</p>
            <blockquote><mark>{source.quote}</mark></blockquote>
          </section>
        )}
      </div>
    </main>
  );
}

type TurnProps = { turn: Turn; role: string; source: Citation | null; onSelect: (citation: Citation) => void };

function TurnCards({ turn, role, source, onSelect }: TurnProps) {
  const status =
    turn.status !== 'writing' ? '' : turn.answer ? 'Checking this answer against the manual…' : 'Searching the manuals…';
  return (
    <>
      <section className="card question">
        <h2 className="role">{role}</h2>
        <p className="answer">{turn.question}</p>
      </section>
      <section className="card" aria-busy={turn.status === 'writing'}>
        <h2>Copilot</h2>
        {turn.answer && <AnswerText text={turn.answer} citations={turn.citations} selected={source} onSelect={onSelect} />}
        {turn.citations.length > 0 && (
          <p className="sources">
            Sources:{' '}
            {turn.citations.map((c) => (
              <Marker key={c.number} citation={c} selected={c === source} onSelect={onSelect} />
            ))}
          </p>
        )}
        {turn.status === 'done' && !turn.covered && <p className="note">No source in the manuals supports an answer.</p>}
        {turn.error && <p className="error" role="alert">{turn.error}</p>}
        <p className="status" role="status">{status}</p>
      </section>
    </>
  );
}
