import type { FieldIssue } from "../../../shell/ui/controls";
import { Field, NumberField, SelectField, TextField } from "../../../shell/ui/controls";
import {
  EVERY_OPTIONS,
  listedTimeZones,
  type ScheduleMethod,
  scheduleSummary,
  timeZoneOptions,
  WEEKDAYS,
  withEvery,
  withMinute,
  withTime,
  withWeekday,
} from "../model/trigger";
import { Advanced } from "./advanced";

const WEEKDAY_OPTIONS = WEEKDAYS.map((name, index) => ({ value: String(index), label: name }));
const ZONES = listedTimeZones();

function Controls({
  method,
  cronProblem,
  onChange,
}: {
  readonly method: ScheduleMethod;
  readonly cronProblem: FieldIssue | null;
  readonly onChange: (method: ScheduleMethod) => void;
}) {
  const time = (
    <Field label="Time">
      <TextField
        label="Time"
        type="time"
        value={method.at}
        onChange={(text) => onChange(withTime(method, text))}
      />
    </Field>
  );
  if (method.every === "hour") {
    return (
      <Field label="Minute past the hour">
        <NumberField
          label="Minute past the hour"
          value={method.minute}
          min={0}
          max={59}
          integer
          onChange={(minute) => onChange(withMinute(method, minute))}
        />
      </Field>
    );
  }
  if (method.every === "cron") {
    return (
      <Field
        label="Cron"
        hint="Five fields: minute, hour, day, month, weekday."
        problem={cronProblem}
      >
        <TextField
          label="Cron"
          value={method.cron}
          mono
          placeholder="0 9 * * 1-5"
          onChange={(cron) => onChange({ ...method, cron })}
        />
      </Field>
    );
  }
  if (method.every === "week") {
    return (
      <div className="card-grid">
        <Field label="Day of week">
          <SelectField
            label="Day of week"
            value={String(method.weekday)}
            options={WEEKDAY_OPTIONS}
            onChange={(day) => onChange(withWeekday(method, day))}
          />
        </Field>
        {time}
      </div>
    );
  }
  return time;
}

export function SchedulePicker({
  method,
  cronProblem,
  zoneProblem,
  onChange,
}: {
  readonly method: ScheduleMethod;
  readonly cronProblem: FieldIssue | null;
  readonly zoneProblem: FieldIssue | null;
  readonly onChange: (method: ScheduleMethod) => void;
}) {
  return (
    <>
      <Field label="Repeat">
        <SelectField
          label="Repeat"
          value={method.every}
          options={EVERY_OPTIONS}
          onChange={(every) => {
            const chosen = EVERY_OPTIONS.find((option) => option.value === every);
            if (chosen) onChange(withEvery(method, chosen.value));
          }}
        />
      </Field>
      <Controls method={method} cronProblem={cronProblem} onChange={onChange} />
      <p className="muted">{scheduleSummary(method)}</p>
      <Advanced summary={`Time zone: ${method.timezone}`}>
        <Field label="Time zone" problem={zoneProblem}>
          <SelectField
            label="Time zone"
            value={method.timezone}
            options={timeZoneOptions(method.timezone, ZONES)}
            onChange={(timezone) => onChange({ ...method, timezone })}
          />
        </Field>
      </Advanced>
    </>
  );
}
