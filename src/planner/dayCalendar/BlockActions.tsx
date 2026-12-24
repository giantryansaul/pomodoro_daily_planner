import type { ReactNode } from "react";
import { IconActionButton } from "../IconActionButton";
import { BlockActionsMenu } from "./BlockActionsMenu";
import type { BlockActionId, BlockFit } from "./blockFit";

export type BlockAction = {
  id: BlockActionId;
  icon: ReactNode;
  ariaLabel: string;
  title: string;
  className?: string;
  disabled?: boolean;
  pressed?: boolean;
  /** Text in the "More actions" menu, where there is room for words. */
  menuLabel: string;
  /** Name for screen readers in the menu, when the text alone does not say which block it acts on. */
  menuAriaLabel?: string;
  run: () => void | Promise<void>;
};

type BlockActionsProps = {
  blockLabel: string;
  actions: BlockAction[];
  fit: BlockFit;
  /** When the block's break starts, e.g. "09:25 AM". */
  breakTime: string;
};

/** The buttons on a calendar block: those that fit, then a menu for the rest. */
export function BlockActions({ blockLabel, actions, fit, breakTime }: BlockActionsProps) {
  const menuActions = actions.filter((action) => fit.menu.includes(action.id));
  return (
    <div className="calendar-actions">
      {actions
        .filter((action) => fit.inline.includes(action.id))
        .map((action) => {
          const button = (
            <IconActionButton
              key={action.id}
              className={action.className}
              ariaLabel={action.ariaLabel}
              title={action.title}
              disabled={action.disabled}
              ariaPressed={action.pressed}
              stopPointerPropagation
              onPress={action.run}
            >
              {action.icon}
            </IconActionButton>
          );
          if (action.id !== "break") return button;
          return (
            <div key={action.id} className="calendar-break-segment calendar-break-segment-inline">
              {fit.showBreakTime && <span>{breakTime}</span>}
              {button}
            </div>
          );
        })}
      {menuActions.length > 0 && <BlockActionsMenu blockLabel={blockLabel} actions={menuActions} />}
    </div>
  );
}
