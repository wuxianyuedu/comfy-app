import {
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isKeyIn } from "~/lib/keyboard";

/** 卡片正文里这些元素自己消费点击：点它们不切换悬停面板固定态。 */
const CARD_INTERACTIVE_SELECTOR =
  'button,a,input,textarea,select,label,[role="button"],[role="checkbox"],[role="menuitem"],[contenteditable="true"]';

const isCardInteractiveTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(CARD_INTERACTIVE_SELECTOR) !== null;

const isCardToggleKey = (event: ReactKeyboardEvent<HTMLDivElement>): boolean =>
  event.target === event.currentTarget && isKeyIn(event.key, ["Space", "Enter"]);

export function useHoverRevealPin(hoverReveal: boolean) {
  const [hoverPinned, setHoverPinned] = useState(false);
  const toggle = () => {
    setHoverPinned((prev) => !prev);
  };
  const onCardClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (hoverReveal && !isCardInteractiveTarget(event.target)) {
      toggle();
    }
  };
  const onCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!hoverReveal || !isCardToggleKey(event)) {
      return;
    }
    event.preventDefault();
    toggle();
  };
  return { hoverPinned, onCardClick, onCardKeyDown };
}
