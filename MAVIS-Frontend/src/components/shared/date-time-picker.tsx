"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale } from "@/lib/i18n/locale-context";

const twoDigits = (value: number) => String(value).padStart(2, "0");

function parseLocalDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [, year, month, day, hour, minute] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function asLocalDateTime(date: Date) {
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}T${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

export function DateTimePicker({
  value,
  onValueChange,
  placeholder,
  disabled = false,
  id,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
}) {
  const { locale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const selected = parseLocalDateTime(value);
  const formattedSelected = selected
    ? new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(selected)
    : null;
  const updateTime = (update: (date: Date) => void) => {
    const next = selected ? new Date(selected) : new Date();
    update(next);
    onValueChange(asLocalDateTime(next));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          className="w-full justify-start gap-2 text-left font-normal"
        >
          <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
          {formattedSelected ?? placeholder ?? t("Select date and time", "Chọn ngày và giờ")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        sticky="always"
        className="z-(--z-feedback) max-h-[calc(100dvh-2rem)] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto p-0"
      >
        <Calendar
          className="w-full"
          classNames={{
            root: "w-full",
            months: "w-full",
            month: "w-full",
          }}
          mode="single"
          selected={selected}
          onSelect={(date) => {
            if (!date) return;
            const current = selected ?? new Date();
            date.setHours(current.getHours(), current.getMinutes(), 0, 0);
            onValueChange(asLocalDateTime(date));
          }}
          initialFocus
        />
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 border-t p-3">
          <label className="grid gap-1 text-xs font-medium">
            {t("Hour", "Giờ")}
            <select
              aria-label={t("Hour", "Giờ")}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={twoDigits((selected ?? new Date()).getHours())}
              onChange={(event) => updateTime((date) => date.setHours(Number(event.target.value)))}
            >
              {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={twoDigits(hour)}>{twoDigits(hour)}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">
            {t("Minute", "Phút")}
            <select
              aria-label={t("Minute", "Phút")}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={twoDigits((selected ?? new Date()).getMinutes())}
              onChange={(event) => updateTime((date) => date.setMinutes(Number(event.target.value)))}
            >
              {Array.from({ length: 60 }, (_, minute) => <option key={minute} value={twoDigits(minute)}>{twoDigits(minute)}</option>)}
            </select>
          </label>
          <Button type="button" size="sm" onClick={() => setOpen(false)}>{t("Done", "Xong")}</Button>
        </div>
        {selected && (
          <div className="border-t px-3 py-2">
            <Button type="button" variant="ghost" size="sm" className="h-7 px-1 text-xs" onClick={() => onValueChange("")}>
              {t("Clear", "Xóa")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
