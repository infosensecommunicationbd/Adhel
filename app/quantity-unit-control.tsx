"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  clampStoredQuantity,
  compatibleQuantityUnits,
  formatQuantity,
  fromStoredQuantity,
  maxStoredLineQuantity,
  normalizeQuantityUnit,
  preferredQuantityUnit,
  quantityButtonStep,
  quantityUnitLabel,
  toStoredQuantity,
} from "../lib/quantity-units";

type QuantityUnitControlProps = {
  value: number;
  stock: number;
  baseUnit: string;
  label: string;
  onChange: (storedQuantity: number) => void | Promise<void>;
  allowZero?: boolean;
  disabled?: boolean;
  className?: string;
};

export function QuantityUnitControl({
  value,
  stock,
  baseUnit,
  label,
  onChange,
  allowZero = true,
  disabled = false,
  className = "",
}: QuantityUnitControlProps) {
  const base = normalizeQuantityUnit(baseUnit);
  const effectiveStock = Math.min(stock, maxStoredLineQuantity(base));
  const units = compatibleQuantityUnits(base);
  const [unit, setUnit] = useState(() => preferredQuantityUnit(base, value));
  const selectedUnit = units.includes(unit) ? unit : units[0];
  const inputRef = useRef<HTMLInputElement>(null);

  const displayValue = fromStoredQuantity(value, base, selectedUnit);
  const displayStock = fromStoredQuantity(effectiveStock, base, selectedUnit);
  const step = quantityButtonStep(selectedUnit, base);

  const setInputFromStored = (stored: number, nextUnit = selectedUnit) => {
    if (!inputRef.current) return;
    inputRef.current.value = formatQuantity(
      fromStoredQuantity(stored, base, nextUnit),
    );
  };

  /* The input stays pleasant to edit (including a temporary empty value), while
     authoritative cart responses still replace it after a completed write. */
  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      if (inputRef.current) {
        inputRef.current.value = formatQuantity(
          fromStoredQuantity(value, base, selectedUnit),
        );
      }
    }
  }, [base, selectedUnit, value]);

  const storedFromInput = (entryUnit = selectedUnit): number | null => {
    const raw = inputRef.current?.value.trim() ?? "";
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    try {
      return clampStoredQuantity(
        toStoredQuantity(parsed, entryUnit, base),
        effectiveStock,
      );
    } catch {
      return null;
    }
  };

  const commitStored = async (next: number, entryUnit = selectedUnit) => {
    if (!allowZero && next <= 0) {
      setInputFromStored(value, entryUnit);
      return;
    }

    setInputFromStored(next, entryUnit);
    try {
      await onChange(next);
    } catch {
      setInputFromStored(value, entryUnit);
    }
  };

  const commitInput = async () => {
    const next = storedFromInput();
    if (next === null) {
      setInputFromStored(value);
      return;
    }
    await commitStored(next);
  };

  const stepQuantity = async (direction: -1 | 1) => {
    const current = Number(inputRef.current?.value ?? displayValue);
    const safeCurrent = Number.isFinite(current) ? current : displayValue;
    const nextDisplay = Math.max(0, safeCurrent + direction * step);
    const next = clampStoredQuantity(
      toStoredQuantity(nextDisplay, selectedUnit, base),
      effectiveStock,
    );
    await commitStored(next);
  };

  const switchUnit = async (nextUnit: string) => {
    const current = storedFromInput();
    const stored = current ?? value;
    setUnit(nextUnit);
    setInputFromStored(stored, nextUnit);
    if (stored !== value) await commitStored(stored, nextUnit);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      setInputFromStored(value);
      event.currentTarget.blur();
    }
  };

  const atStock = value >= clampStoredQuantity(effectiveStock, effectiveStock);
  const decreaseDisabled =
    disabled || value <= 0 || (!allowZero && displayValue <= step);

  return (
    <div className={`unit-quantity-control ${className}`.trim()}>
      <div className="unit-quantity-stepper">
        <button
          type="button"
          onClick={() => void stepQuantity(-1)}
          disabled={decreaseDisabled}
          aria-label={`Decrease ${label} quantity`}
        >
          <Minus size={15} />
        </button>
        <input
          ref={inputRef}
          className="unit-quantity-input"
          type="number"
          inputMode="decimal"
          min={allowZero ? 0 : 0.001}
          max={displayStock}
          step="0.001"
          defaultValue={formatQuantity(displayValue)}
          disabled={disabled}
          aria-label={`${label} quantity in ${quantityUnitLabel(selectedUnit)}`}
          onBlur={() => void commitInput()}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          onClick={() => void stepQuantity(1)}
          disabled={disabled || atStock}
          aria-label={`Increase ${label} quantity`}
        >
          <Plus size={15} />
        </button>
      </div>
      {units.length > 1 ? (
        <select
          value={selectedUnit}
          onChange={(event) => void switchUnit(event.target.value)}
          disabled={disabled}
          aria-label={`${label} quantity unit`}
        >
          {units.map((option) => (
            <option value={option} key={option}>
              {quantityUnitLabel(option)}
            </option>
          ))}
        </select>
      ) : (
        <span className="unit-quantity-static">{quantityUnitLabel(selectedUnit)}</span>
      )}
    </div>
  );
}
