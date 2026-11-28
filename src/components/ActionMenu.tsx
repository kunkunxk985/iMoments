import type { ReactNode } from "react";
import { DropdownMenu } from "radix-ui";

export type MenuItem = {
  icon: ReactNode;
  label: string;
  hint?: string;
  danger?: boolean;
  onSelect: () => void;
} | "separator";

/** Small dropdown for secondary actions, so headers keep one obvious primary button. */
export function ActionMenu({ trigger, items, label, align = "end" }: {
  trigger: ReactNode; items: MenuItem[]; label: string; align?: "start" | "end";
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild aria-label={label}>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="g-menu" align={align} sideOffset={8} collisionPadding={12}>
          {items.map((item, index) => item === "separator"
            ? <DropdownMenu.Separator key={`sep-${index}`} className="g-menu-sep" />
            : (
              <DropdownMenu.Item key={item.label} className="g-menu-item" data-danger={item.danger || undefined} onSelect={item.onSelect}>
                <span className="g-menu-icon">{item.icon}</span>
                <span className="g-menu-text"><b>{item.label}</b>{item.hint ? <small>{item.hint}</small> : null}</span>
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
