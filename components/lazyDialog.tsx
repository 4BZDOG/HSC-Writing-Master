import { lazy, Suspense, useState, type ComponentType } from 'react';

/**
 * A dialog that is downloaded the first time it is opened, not with the screen
 * that holds its button.
 *
 * `React.lazy` alone would fetch the dialog's chunk as soon as its parent
 * mounts, even for a student who never opens it. This wrapper waits for
 * `isOpen` to turn true once, then keeps the dialog mounted, so its own state
 * (a half-typed prompt, a scroll position) survives closing and reopening just
 * as it did when the dialog was imported directly. Until then it renders
 * nothing, the same as the dialog does while closed.
 */
export const lazyDialog = <P extends { isOpen: boolean }>(
  load: () => Promise<{ default: ComponentType<P> }>
): ComponentType<P> => {
  const Dialog = lazy(load);
  const LazyDialog = (props: P) => {
    const [opened, setOpened] = useState(props.isOpen);
    if (props.isOpen && !opened) setOpened(true);
    if (!opened) return null;
    return (
      <Suspense fallback={null}>
        <Dialog {...props} />
      </Suspense>
    );
  };
  return LazyDialog;
};
