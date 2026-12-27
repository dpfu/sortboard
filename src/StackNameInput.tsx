import * as React from 'react';

export function StackNameInput({ name, onCommit, onClose }: { name: string; onCommit: (name: string) => void; onClose: (restoreFocus: boolean) => void }) {
  const [value, setValue] = React.useState(name);
  const restoreFocus = React.useRef(false);
  return <input className="stackHalo__handle stackHalo__nameInput" aria-label="Stack name"
    aria-description="Press Enter to save or Esc to keep the previous name." autoFocus value={value}
    onFocus={event => event.currentTarget.select()}
    onChange={event => setValue(event.currentTarget.value)}
    onPointerDown={event => event.stopPropagation()}
    onBlur={() => { if (value.trim()) onCommit(value.trim()); onClose(restoreFocus.current); }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); restoreFocus.current = true; event.currentTarget.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); }
    }} />;
}
