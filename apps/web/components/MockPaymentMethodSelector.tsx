"use client";

import type { PaymentMethod } from "@/types/brewlite";

const PAYMENT_OPTIONS: ReadonlyArray<{
  value: PaymentMethod;
  label: string;
  hint: string;
}> = [
  {
    value: "E_WALLET",
    label: "Ví điện tử",
    hint: "MoMo, ZaloPay, ShopeePay",
  },
  {
    value: "BANK_CARD",
    label: "Thẻ ngân hàng",
    hint: "Nội địa / Quốc tế",
  },
];

type MockPaymentMethodSelectorProps = {
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
  name?: string;
  disabled?: boolean;
};

/** Bộ chọn phương thức thanh toán (Ví điện tử / Thẻ ngân hàng) cho chế độ thử nghiệm. */
export default function MockPaymentMethodSelector({
  value,
  onChange,
  name = "mock-payment-method",
  disabled = false,
}: MockPaymentMethodSelectorProps) {
  return (
    <fieldset className="mt-2.5 border-t border-amber-200/60 pt-2.5">
      <legend className="text-xs font-semibold text-amber-950">
        Phương thức thanh toán
      </legend>
      <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup">
        {PAYMENT_OPTIONS.map((option) => {
          const selected = value === option.value;
          return (
            <label
              key={option.value}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-xs transition ${
                selected
                  ? "border-amber-700 bg-white text-amber-950 ring-1 ring-amber-700"
                  : "border-amber-200 bg-amber-50/60 text-slate-700 hover:border-amber-400"
              } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={selected}
                disabled={disabled}
                onChange={() => onChange(option.value)}
                className="mt-0.5 h-3.5 w-3.5 border-amber-400 text-amber-800 focus:ring-amber-600"
              />
              <span>
                <span className="block font-semibold">{option.label}</span>
                <span className="block text-[11px] text-slate-500">{option.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
