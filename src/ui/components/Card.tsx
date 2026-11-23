/** A settings card (a panel of rows) and one row in it: a name, a line of help, and the control on the right. */
import type { ReactNode } from "react";
import { cx } from "./cx";

export function Card({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-base font-semibold">{title}</h2>
      {help && <p className="mb-3 mt-1 text-sm text-soft">{help}</p>}
      <div className={cx("divide-y divide-line overflow-hidden rounded-panel border border-line bg-panel", !help && "mt-3")}>{children}</div>
    </section>
  );
}

export function SettingRow({ title, help, children, id }: { title: string; help?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3" data-setting={id}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        {help && <div className="mt-0.5 text-sm text-soft">{help}</div>}
      </div>
      {children}
    </div>
  );
}
