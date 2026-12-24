import { useState, useSyncExternalStore } from 'react';
import { progressOf, type AiProgress, type AiWait } from '../services/aiCore';

const IDLE: AiProgress = { phase: 'started', message: '' };
const NOTHING = { subscribe: () => () => {}, latest: () => IDLE };

const isOver = ({ phase }: AiProgress): boolean => phase === 'done' || phase === 'error';

/**
 * Where an AI wait has got to, redrawing the caller each time it moves. A wait that was over
 * before the caller was drawn is an earlier one, so it reads as not started: a card can be on
 * screen before its call begins, while pages are being prepared for it.
 */
export const useAiProgress = (wait?: AiWait): AiProgress => {
  const { subscribe, latest } = wait ? progressOf(wait) : NOTHING;
  const progress = useSyncExternalStore(subscribe, latest);
  const [earlier] = useState(() => (isOver(progress) ? progress : null));
  return progress === earlier ? IDLE : progress;
};

/**
 * What an ordinary call says about itself: whether the model has begun to write, how much it
 * has written, and the plain sentence for a retry or a change of model.
 */
export const describeProgress = ({ phase, message, words }: AiProgress) => ({
  writing: phase === 'writing' || phase === 'parsing' || phase === 'done',
  detail: phase === 'writing' && words ? `${words} words so far` : undefined,
  trouble:
    (phase === 'retrying' || phase === 'fallback') && message
      ? message.replace(/\.{3}$/, '')
      : undefined,
});
