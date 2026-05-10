import type { ReactNode } from "react";

export type IconActionButtonProps = {
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
  ariaPressed?: boolean;
  /** Prevents parent pointer handlers (e.g. calendar drag) from seeing the event. */
  stopPointerPropagation?: boolean;
  onPress: () => void | Promise<void>;
  children: ReactNode;
};

export function IconActionButton({
  ariaLabel,
  title,
  disabled = false,
  className,
  type = "button",
  ariaPressed,
  stopPointerPropagation = false,
  onPress,
  children,
}: IconActionButtonProps) {
  return (
    <button
      type={type}
      className={className}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      {...(ariaPressed === undefined ? {} : { "aria-pressed": ariaPressed })}
      onPointerDown={stopPointerPropagation ? (e) => e.stopPropagation() : undefined}
      onClick={() => void onPress()}
    >
      {children}
    </button>
  );
}
