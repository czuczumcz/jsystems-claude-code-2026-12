"use client";

import { categoryLabel, orderStatusLabel, type OrderItem, type OrderResponse } from "@/shared";
import { customerHistoryLine } from "./format";
import { cn } from "cn";

interface OrderSummaryProps {
  data: OrderResponse;
  pickedProductId: number | null;
  onPick: (item: OrderItem) => void;
}

/** Order box shown after a successful lookup: date, status (warning when not completed), selectable items, history. */
export function OrderSummary({ data, pickedProductId, onPick }: OrderSummaryProps) {
  const { order, customerHistory } = data;
  const statusWarning = order.status !== "completed";
  return (
    <div data-testid="order-summary" className="space-y-3 rounded-lg border border-border bg-background-light p-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-text-secondary">Data zamówienia</dt>
        <dd className="font-medium">{order.orderDate}</dd>
        <dt className="text-text-secondary">Status</dt>
        <dd className="font-medium">{orderStatusLabel(order.status)}</dd>
      </dl>
      {statusWarning ? (
        <div role="status" className="rounded-lg border border-[#C7431C] bg-[#FFF2EE] px-3 py-2 text-sm text-[#262626]">
          Uwaga: zamówienie ma status „{orderStatusLabel(order.status)}”.
        </div>
      ) : null}
      <div className="space-y-2">
        <p className="text-sm font-medium">Wybierz produkt z zamówienia</p>
        <ul className="space-y-2">
          {order.items.map((item) => {
            const picked = item.productId === pickedProductId;
            return (
              <li key={item.productId}>
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onPick(item)}
                  className={cn(
                    "flex w-full items-center justify-between gap-4 rounded-lg border px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    picked ? "border-[#C7431C] bg-[#FFF2EE]" : "border-border bg-white hover:bg-muted",
                  )}
                >
                  <span className="font-medium">{item.name}</span>
                  <span className="text-text-secondary">
                    {categoryLabel(item.category)} · Ilość: {item.quantity}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="text-sm">{customerHistoryLine(customerHistory.priorComplaints, customerHistory.priorReturns)}</p>
    </div>
  );
}
