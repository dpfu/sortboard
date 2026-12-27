import { forwardRef, type HTMLAttributes } from 'react';

type MotionProps = HTMLAttributes<HTMLDivElement> & {
  animate?: { x?: number; y?: number };
  initial?: unknown;
  drag?: unknown;
  dragControls?: unknown;
  dragListener?: unknown;
  dragConstraints?: unknown;
  dragMomentum?: unknown;
  dragElastic?: unknown;
  transition?: unknown;
  whileDrag?: unknown;
  onAnimationComplete?: unknown;
};

export const motion = {
  div: forwardRef<HTMLDivElement, MotionProps>(({
    animate, initial: _initial, drag: _drag, dragControls: _controls, dragListener: _listener,
    dragConstraints: _constraints, dragMomentum: _momentum, dragElastic: _elastic,
    transition: _transition, whileDrag: _whileDrag, onDrag: _move, onDragStart: _start,
    onDragEnd: _end, onAnimationComplete: _complete, ...props
  }, ref) => <div {...props} ref={ref} data-replay-x={animate?.x} data-replay-y={animate?.y} />),
};

export const useMotionValue = () => ({ set: () => undefined });
export const useSpring = (value: unknown) => value;
export const useReducedMotion = () => false;
export const useDragControls = () => ({ start: () => undefined });
