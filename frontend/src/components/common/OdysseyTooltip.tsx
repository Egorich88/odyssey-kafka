import { createPortal } from 'react-dom';
import { Tooltip, type ITooltip } from 'react-tooltip';
import { useLayoutEffect, useState } from 'react';

// Портал и фиксированное позиционирование исключают обрезание подсказки панелями.
export default function OdysseyTooltip({ className = '', globalCloseEvents, ...props }: ITooltip) {
  const [container, setContainer] = useState<HTMLElement>(document.body);
  useLayoutEffect(() => {
    const trigger = Array.from(document.querySelectorAll('[data-tooltip-id]'))
      .find(element => element.getAttribute('data-tooltip-id') === props.id);
    setContainer(trigger?.closest('dialog[open]') ?? document.body);
  }, [props.id]);
  return createPortal(<Tooltip {...props} offset={12} positionStrategy="fixed"
    globalCloseEvents={{ escape: true, ...globalCloseEvents }}
    className={`odyssey-tooltip ${className}`} />, container);
}
