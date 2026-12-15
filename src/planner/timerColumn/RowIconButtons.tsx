import type { ReactNode } from "react";
import { IconActionButton } from "../IconActionButton";

export type RowIconAction = {
  ariaLabel: string;
  title?: string;
  className?: string;
  ariaPressed?: boolean;
  disabled?: boolean;
  onPress: () => void | Promise<void>;
  icon: ReactNode;
};

export type RowIconButtonsProps = {
  actions: RowIconAction[];
};

export function RowIconButtons({ actions }: RowIconButtonsProps) {
  return (
    <div className="timeline-task-row-icons">
      {actions.map((action) => (
        <IconActionButton
          key={action.ariaLabel}
          className={action.className ?? "timeline-row-icon-btn"}
          ariaLabel={action.ariaLabel}
          title={action.title}
          ariaPressed={action.ariaPressed}
          disabled={action.disabled}
          onPress={action.onPress}
        >
          {action.icon}
        </IconActionButton>
      ))}
    </div>
  );
}

