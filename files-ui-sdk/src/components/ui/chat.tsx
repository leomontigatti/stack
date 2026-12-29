import { cn } from "cn";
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

/** What the reader's place is kept by: a part that starts in view, and how far it is from the top. */
function anchorOf(viewport: HTMLElement) {
  const top = topOf(viewport);
  const parts = [...viewport.querySelectorAll("[data-chat-part]")];
  // One that starts above may still grow over it, such as a photo that loads.
  const part =
    parts.find((one) => topOf(one) >= top) ??
    parts.findLast((one) => one.getBoundingClientRect().bottom >= top);
  return part ? { part, offset: topOf(part) - top } : null;
}

function useScrollPlace(children: ReactNode) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** Kept where it is as the rest changes; null while following the newest. */
  const anchor = useRef<ReturnType<typeof anchorOf>>(null);
  /** On its way to the newest, not there yet. */
  const isJumping = useRef(false);
  const lastTop = useRef(0);
  /** Null until the newest is in view, as in what a server sends. */
  const [place, setPlace] = useState<Place | null>(null);

  const look = useCallback((element: HTMLElement) => {
    const next = placeOf(element);
    setPlace((last) =>
      last?.above === next.above && last.below === next.below && last.day === next.day
        ? last
        : next,
    );
    return next;
  }, []);

  const jump = useCallback((element: HTMLElement) => {
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    isJumping.current = !isStill;
    element.scrollTo({ top: element.scrollHeight, behavior: isStill ? "auto" : "smooth" });
  }, []);

  const hold = useCallback(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }
    const kept = anchor.current;
    if (kept?.part.isConnected) {
      element.scrollTop += topOf(kept.part) - topOf(element) - kept.offset;
    } else if (isJumping.current) {
      // The end moved on the way there.
      jump(element);
    } else {
      element.scrollTop = element.scrollHeight;
    }
    lastTop.current = element.scrollTop;
    look(element);
  }, [look, jump]);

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
      if (!below || wentUp) {
        isJumping.current = false;
      }
      // Following ends only by going up: what arrives makes the end further by itself.
      if (!below) {
        anchor.current = null;
      } else if (wentUp || anchor.current !== null) {
        anchor.current = anchorOf(element);
      }
    },
    scrollToNewest() {
      anchor.current = null;
      if (viewport.current) {
        jump(viewport.current);
      }
    },
  };
}

/** What a chat has to know of a message, to count and announce those that arrive. */
interface Arriving {
  id: number | string;
  fromMe: boolean;
}

/** The contact's messages after `id`, of those that came at the end and not of older ones. */
function receivedAfter(messages: readonly Arriving[], id: Arriving["id"] | undefined) {
  const index = messages.findIndex((message) => message.id === id);
  return index === -1 ? [] : messages.slice(index + 1).filter(({ fromMe }) => !fromMe);
}

/** How many arrived while the reader was further up, and the last to arrive while they were not. */
function useArrivals(messages: readonly Arriving[], isAway: boolean) {
  const newest = messages.at(-1)?.id;
  const [seen, setSeen] = useState(newest);
  const [last, setLast] = useState(newest);
  const [heard, setHeard] = useState<Arriving["id"] | null>(null);
  if (last !== newest) {
    setLast(newest);
    setHeard(isAway ? null : (receivedAfter(messages, last).at(-1)?.id ?? null));
  }
  if (!isAway && seen !== newest) {
    setSeen(newest);
  }
  return { unseen: isAway ? receivedAfter(messages, seen).length : 0, heard };
}

export function Chat(props: {
  /** Every message, oldest first: the contact's that arrive are counted and announced. */
  messages: readonly Arriving[];
  /** Above the oldest message, such as the button that brings the earlier ones. */
  before?: ReactNode;
  /** `ChatItem`s, oldest first. */
  children: ReactNode;
  /** The reply box, told how to show what it sent. */
  footer: (scrollToNewest: () => void) => ReactNode;
}) {
  const { viewport, content, place, onScroll, scrollToNewest } = useScrollPlace(props.children);
  const { unseen, heard } = useArrivals(props.messages, place?.below ?? false);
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
          className={cn(
            "size-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] [scrollbar-width:none] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
            place === null && "invisible",
          )}
        >
          <div ref={content} className="flex flex-col gap-6 px-4 py-6">
            {props.before}
            {props.children}
          </div>
        </div>
        {place?.above && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0">
            {place.day !== null && (
              <div className="bg-background px-4 pt-2">
                <DayLine label={place.day} />
              </div>
            )}
            <div className="h-6 bg-linear-to-b from-background to-transparent" />
          </div>
        )}
        {place?.below && (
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
          {/* Keyed, so the same words are said again for the next one. */}
          {unseen === 0 && heard !== null && <span key={heard}>Mensaje nuevo</span>}
        </p>
      </div>
      {props.footer(scrollToNewest)}
    </>
  );
}

/** One sender's run of messages; `day` starts a new day. */
export const ChatItem = (props: { day?: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-6">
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
