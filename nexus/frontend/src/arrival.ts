import { useEffect, useRef } from "react";
import { type Route, titleOf } from "./route";

const page = () => document.querySelector<HTMLElement>("main:not([hidden])");

// Puts the keyboard, and what a screen reader says next, at the start of the page.
export function focusPage() {
  const heading = page()?.querySelector<HTMLElement>("h1") ?? page();
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

// What a browser does when it opens a page, and does not do when only the address changes: the
// title of the tab, the top of the page, and the focus, which was on a link that is gone.
export function useArrival(route: Route) {
  const title = titleOf(route);
  const shown = useRef(title);
  useEffect(() => {
    document.title = title;
    if (shown.current === title) return;
    shown.current = title;
    page()?.scrollTo(0, 0);
    focusPage();
  }, [title]);
}
