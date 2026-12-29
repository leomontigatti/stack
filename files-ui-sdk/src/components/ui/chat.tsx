import { ArrowDownIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { IconTooltip } from "#/components/ui/icon-tooltip.tsx";

// The messages of a conversation: it opens at the newest and follows it, unless the reader went
// up. Then what they read stays put, whatever arrives below, loads above or changes size.

/** This close to the end, in pixels, is at the end. */
const endSlack = 8;

interface Place {
  above: boolean;
  below: boolean;
  /** The day of what is at the top, once its own separator went past it. */
  day: string | null;
}

const topOf = (element: Element) => element.getBoundingClientRect().top;

function placeOf(viewport: HTMLElement): Place {
  const top = topOf(viewport) + 0.5;
  const passed = [...viewport.querySelectorAll<HTMLElement>("[data-chat-day]")].filter(
    (day) => topOf(day) <= top,
  );
  return {
    above: viewport.scrollTop > 1,
    below: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > endSlack,
    day: passed.at(-1)?.dataset["chatDay"] ?? null,
  };
}

/** The first message in view, and how far it is from the top. */
function firstInView(viewport: HTMLElement) {
  const top = topOf(viewport);
  const element = [...viewport.querySelectorAll<HTMLElement>("[data-chat-item]")].find(
    (item) => item.getBoundingClientRect().bottom >= top,
  );
  return element ? { id: element.dataset["chatItem"], offset: topOf(element) - top } : null;
}

function useScrollPlace(children: ReactNode) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** What the reader is at, kept there as the rest changes; null while following the newest. */
  const reading = useRef<ReturnType<typeof firstInView>>(null);
  const lastTop = useRef(0);
  const [place, setPlace] = useState<Place>({ above: false, below: false, day: null });

  const look = useCallback((element: HTMLElement) => {
    const next = placeOf(element);
    setPlace((last) =>
      last.above === next.above && last.below === next.below && last.day === next.day ? last : next,
    );
    return next;
  }, []);

  const hold = useCallback(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    const kept = reading.current;
    if (kept === null) {
      element.scrollTop = element.scrollHeight;
    } else {
      const item = element.querySelector(`[data-chat-item="${CSS.escape(kept.id ?? "")}"]`);
      if (item) {
        element.scrollTop += topOf(item) - topOf(element) - kept.offset;
      }
    }
    lastTop.current = element.scrollTop;
    look(element);
  }, [look]);

  // Before the browser paints, so nothing is seen to jump.
  useLayoutEffect(hold, [hold, children]);
  useEffect(() => {
    // What changes size by itself: a photo that loads, the reply box as it grows, the window.
    const sizes = new ResizeObserver(hold);
    for (const { current } of [viewport, content]) {
      if (current) {
        sizes.observe(current);
      }
    }
    return () => sizes.disconnect();
  }, [hold]);

  return {
    viewport,
    content,
    place,
    onScroll() {
      const element = viewport.current;
      if (!element) {
        return;
      }
      const wentUp = element.scrollTop < lastTop.current - 1;
      lastTop.current = element.scrollTop;
      const { below } = look(element);
      // Following ends only by going up: what arrives makes the end further by itself.
      if (!below) {
        reading.current = null;
      } else if (wentUp || reading.current !== null) {
        reading.current = firstInView(element);
      }
    },
    scrollToNewest() {
      reading.current = null;
      const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
      viewport.current?.scrollTo({
        top: viewport.current.scrollHeight,
        behavior: isStill ? "auto" : "smooth",
      });
    },
  };
}

/** How many of the contact's messages arrived while the reader was further up. */
function useUnseen(received: readonly (number | string)[], isAway: boolean) {
  const newest = received.at(-1);
  const [seen, setSeen] = useState(newest);
  if (!isAway && seen !== newest) {
    setSeen(newest);
  }
  if (!isAway || seen === newest) {
    return 0;
  }
  const last = seen === undefined ? -1 : received.indexOf(seen);
  return last === -1 && seen !== undefined ? 0 : received.length - 1 - last;
}

export function Chat(props: {
  /** The ids of the contact's messages, oldest first: those that arrive out of view are counted. */
  received: readonly (number | string)[];
  /** Above the oldest message, such as the button that brings the earlier ones. */
  before?: ReactNode;
  /** `ChatItem`s, oldest first. */
  children: ReactNode;
  /** The reply box, told how to show what it sent. */
  footer: (scrollToNewest: () => void) => ReactNode;
}) {
  const { viewport, content, place, onScroll, scrollToNewest } = useScrollPlace(props.children);
  const unseen = useUnseen(props.received, place.below);
  const label = "Ir al último mensaje";
  return (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={viewport}
          role="region"
          aria-label="Mensajes"
          tabIndex={0}
          onScroll={onScroll}
          className="size-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] [scrollbar-width:none] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <div ref={content} className="flex flex-col gap-6 px-4 py-6">
            {props.before}
            {props.children}
          </div>
        </div>
        {place.above && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0">
            {place.day !== null && (
              <div className="bg-background px-4 pt-2">
                <DayLine label={place.day} />
              </div>
            )}
            <div className="h-6 bg-linear-to-b from-background to-transparent" />
          </div>
        )}
        {place.below && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-background to-transparent"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <IconTooltip
                label={label}
                render={
                  <Button
                    variant="outline"
                    size={unseen > 0 ? "default" : "icon"}
                    className="pointer-events-auto rounded-full shadow-sm dark:bg-background"
                    aria-label={label}
                    onClick={scrollToNewest}
                  />
                }
              >
                <ArrowDownIcon aria-hidden="true" />
                {unseen > 0 && <Badge variant="primary">{unseen}</Badge>}
              </IconTooltip>
            </div>
          </>
        )}
        <p role="status" className="sr-only">
          {unseen > 0 && (unseen === 1 ? "1 mensaje nuevo" : `${unseen} mensajes nuevos`)}
        </p>
      </div>
      {props.footer(scrollToNewest)}
    </>
  );
}

/** What the reader's place is kept by, one sender's run of messages; `day` starts a new day. */
export const ChatItem = (props: { id: number | string; day?: string; children: ReactNode }) => (
  <div data-chat-item={props.id} className="flex min-w-0 flex-col gap-6">
    {props.day !== undefined && (
      <div data-chat-day={props.day}>
        <DayLine label={props.day} />
      </div>
    )}
    {props.children}
  </div>
);

const DayLine = ({ label }: { label: string }) => (
  <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
    {label}
  </p>
);
