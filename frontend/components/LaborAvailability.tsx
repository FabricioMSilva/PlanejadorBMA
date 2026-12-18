import { useState } from "react";
import { Check, Copy, Minus } from "lucide-react";
import { daysBetween } from "@/utils/pcmDashboard";
import { feriadosNacionaisBrasil } from "@/utils/laborPlanning";
import PlanningDateInput from "@/components/PlanningDateInput";

type Props = {
  inicio: string; fim: string; matricula: string; disponiveis: string[]; diasRegulares: string[];
  specialDates?: Record<string, string>;
  compact?: boolean;
  onChange: (days: string[]) => void; onCopy: () => void; canCopy: boolean;
};

export default function LaborAvailability({ inicio, fim, matricula, disponiveis, diasRegulares, specialDates = {}, compact = false, onChange, onCopy, canCopy }: Props) {
  const days = daysBetween(inicio, fim);
  const selected = new Set(disponiveis.filter((day) => day >= inicio && day <= fim));
  const [from, setFrom] = useState(inicio);
  const [to, setTo] = useState(fim);
  const regular = new Set(diasRegulares);
  const holidays = new Set([...new Set(days.map((day) => Number(day.slice(0, 4))))]
    .flatMap((year) => [...feriadosNacionaisBrasil(year)]));
  const mode = !selected.size ? "none" : selected.size === days.length ? "all"
    : diasRegulares.length > 0 && selected.size === diasRegulares.length && diasRegulares.every((day) => selected.has(day)) ? "regular" : "custom";
  if (compact) return <div className="grid min-w-0 gap-1" role="group" aria-label={`Disponibilidade por dia de ${matricula}`} style={{ gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))` }}>
    {days.map((day) => {
      const date = new Date(`${day}T00:00:00Z`);
      const available = selected.has(day);
      const regularDay = regular.has(day);
      const overtime = available && !regularDay;
      const title = specialDates[day] || (regularDay ? (available ? "Jornada normal" : "Indisponibilidade manual") : "Folga / fora da jornada");
      const appearance = overtime ? "border-warning/30 bg-warning/10 text-warning"
        : available ? "border-success/20 bg-success/10 text-success"
          : "border-border bg-muted/60 text-muted-foreground";
      return <button key={day} type="button" aria-pressed={available}
        aria-label={`${available ? "Disponível" : regularDay ? "Indisponibilidade manual" : "Folga"} ${matricula} em ${day}${specialDates[day] ? ` · ${specialDates[day]}` : ""}`}
        title={`${title} · clique para ${available ? "desmarcar" : "marcar"}`}
        onClick={() => {
          const next = new Set(selected);
          if (next.has(day)) next.delete(day); else next.add(day);
          onChange([...next].sort());
        }}
        className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded border px-0.5 py-1 text-[9px] leading-3 transition-colors hover:border-primary/40 ${appearance}`}>
        <span className="font-semibold">{new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(date).replace(".", "")}</span>
        <span>{new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(date)}</span>
        {available ? <Check size={11} aria-hidden="true" /> : <Minus size={11} aria-hidden="true" />}
      </button>;
    })}
  </div>;
  return <div className="min-w-0 space-y-1.5">
    <select aria-label={`Disponibilidade de ${matricula}`} value={mode}
      onChange={(event) => {
        const value = event.target.value;
        onChange(value === "none" ? [] : value === "all" ? days : value === "regular" ? diasRegulares : [...selected]);
      }} className="h-8 max-w-full rounded-md border border-input bg-surface px-2 text-xs text-foreground">
      <option value="regular">Jornada normal · 8 h/dia</option>
      <option value="all">Todos os dias · 8 h/dia</option>
      <option value="custom" disabled>Dias personalizados · 8 h/dia</option>
      <option value="none">Nenhum dia disponível</option>
    </select>
    <div className="flex flex-wrap gap-1" role="group" aria-label={`Dias disponíveis de ${matricula}`}>
        {days.map((day) => {
          const date = new Date(`${day}T00:00:00Z`);
          const weekend = [0, 6].includes(date.getUTCDay());
          const special = specialDates[day];
          const holiday = holidays.has(day);
          const available = selected.has(day);
          const overtime = available && !regular.has(day);
          const appearance = overtime ? "border-warning/50 bg-warning/20 text-warning"
            : available ? "border-success/30 bg-success/10 text-success"
              : weekend ? "border-border bg-muted text-muted-foreground"
                : "border-border bg-surface-sunken text-muted-foreground";
          return <button key={day} type="button" aria-pressed={available}
          aria-label={`${overtime ? "Hora extra" : available ? "Disponível" : "Indisponível"} ${matricula} em ${day}${holiday ? " · Feriado nacional" : ""}${special ? ` · ${special}` : ""}`}
          title={special || holiday ? `${day}: ${[holiday ? "Feriado nacional" : "", special ?? "", overtime ? "Hora extra · 8 h" : ""].filter(Boolean).join(" · ")}` : overtime ? `${day}: Hora extra · 8 h` : undefined}
          onClick={() => {
            const next = new Set(selected);
            if (next.has(day)) next.delete(day); else next.add(day);
            onChange([...next].sort());
          }}
          className={`flex min-h-10 min-w-10 flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1 text-[11px] leading-3 transition duration-150 hover:-translate-y-px active:scale-[.97] motion-reduce:transform-none ${appearance}`}>
          <span className="font-semibold">{new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(date).replace(".", "")}</span>
          <span>{new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(date)}</span>
        </button>;
        })}
    </div>
    <div className="flex flex-wrap items-end gap-1 text-[10px] min-[1280px]:flex-nowrap">
      <label className="w-[88px] shrink-0 text-muted-foreground">De<PlanningDateInput aria-label={`Disponibilidade inicial de ${matricula}`} min={inicio} max={fim} value={from} onChange={setFrom} className="mt-0.5 h-7 w-full rounded-md border border-input bg-surface px-1.5 text-[10px] text-foreground" /></label>
      <label className="w-[88px] shrink-0 text-muted-foreground">Até<PlanningDateInput aria-label={`Disponibilidade final de ${matricula}`} min={inicio} max={fim} value={to} onChange={setTo} className="mt-0.5 h-7 w-full rounded-md border border-input bg-surface px-1.5 text-[10px] text-foreground" /></label>
        <button type="button" disabled={from < inicio || to > fim || !from || !to || from > to}
          onClick={() => onChange([...new Set([...selected, ...daysBetween(from, to)])].sort())}
          aria-label="Marcar intervalo de disponibilidade" title="Marcar intervalo"
          className="h-7 shrink-0 whitespace-nowrap rounded-md border border-border bg-surface px-1.5 text-[10px] text-primary hover:bg-muted disabled:opacity-40">Marcar intervalo</button>
        <button type="button" disabled={from < inicio || to > fim || !from || !to || from > to}
          onClick={() => onChange([...selected].filter((day) => day < from || day > to).sort())}
          aria-label="Retirar intervalo de disponibilidade" title="Retirar intervalo"
          className="h-7 shrink-0 whitespace-nowrap rounded-md border border-border bg-surface px-1.5 text-[10px] text-primary hover:bg-muted disabled:opacity-40">Retirar intervalo</button>
    </div>
    {canCopy && <button type="button" onClick={onCopy} className="inline-flex items-center gap-1.5 text-[10px] text-primary underline underline-offset-2"><Copy size={12} />Copiar dias aos executantes selecionados</button>}
  </div>;
}
