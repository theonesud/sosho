import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { TemplateRef } from "./node-rules";

interface TemplateInsertProps {
  readonly label: string;
  readonly refs: readonly TemplateRef[];
  readonly disabled: boolean;
  readonly onInsert: (text: string) => void;
}

export function TemplateInsert({ label, refs, disabled, onInsert }: TemplateInsertProps) {
  return (
    <div className="form-template">
      <Select
        value={null}
        disabled={disabled}
        placeholder="Insert reference"
        onValueChange={(next) => {
          if (typeof next === "string") onInsert(next);
        }}
      >
        <SelectTrigger aria-label={`Insert reference into ${label}`}>
          <SelectValue>Insert reference</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {refs.map((ref) => (
            <SelectItem key={ref.text} value={ref.text}>
              {ref.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
