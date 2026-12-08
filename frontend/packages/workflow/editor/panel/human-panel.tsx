import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Field, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { TypeKindSelect, TypeNested } from "../../forms/type-editor";
import { fieldProblem } from "../../model/problems";
import type {
  DerivedPorts,
  HumanQuestion,
  NodeOf,
  Problem,
  ValueSource,
  Wire,
} from "../../model/schema/workflow";
import { cleanName, typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";
import { missingNames, wiredNames } from "./agent-logic";
import { freshQuestion, questionNameTaken, reviewRows } from "./human-logic";
import { PromptEditor } from "./prompt-editor";
import { ExpandableText, WiredRows } from "./sections";

type Props = {
  readonly node: NodeOf<"human">;
  readonly ports: DerivedPorts;
  readonly sources: Readonly<Record<string, ValueSource>>;
  readonly wires: readonly Wire[];
  readonly problems: readonly Problem[];
  readonly labelOf: (nodeId: string) => string;
  readonly inputs: ReactNode;
  readonly onChange: (node: NodeOf<"human">) => void;
};

function QuestionRow({
  question,
  at,
  open,
  taken,
  onToggle,
  onChange,
  onRemove,
}: {
  readonly question: HumanQuestion;
  readonly at: number;
  readonly open: boolean;
  readonly taken: boolean;
  readonly onToggle: () => void;
  readonly onChange: (question: HumanQuestion) => void;
  readonly onRemove: () => void;
}) {
  const label = `Question ${at + 1}`;
  return (
    <div className="summary-item" data-open={open ? "" : undefined}>
      <div className="summary-head">
        <button type="button" className="summary-row" aria-expanded={open} onClick={onToggle}>
          <Icon
            name="chevronRight"
            size={14}
            className="summary-chevron"
            data-open={open ? "" : undefined}
          />
          <span className="summary-name">{question.name}</span>
          <span className="summary-meta">{typeLabel(question.type)}</span>
        </button>
        <IconTip icon="x" label={`Remove ${label}`} onClick={onRemove} />
      </div>
      {open ? (
        <div className="summary-body">
          <Field
            label="Name"
            problem={taken ? { severity: "error", message: "This name is already in use." } : null}
          >
            <TextField
              label={`${label} name`}
              value={question.name}
              onChange={(name) => onChange({ ...question, name: cleanName(name) })}
            />
          </Field>
          <Field label="Type">
            <TypeKindSelect
              type={question.type}
              label={label}
              onChange={(type) => onChange({ ...question, type })}
            />
          </Field>
          <TypeNested
            type={question.type}
            label={label}
            onChange={(type) => onChange({ ...question, type })}
          />
        </div>
      ) : null}
    </div>
  );
}

export function HumanPanel({
  node,
  ports,
  sources,
  wires,
  problems,
  labelOf,
  inputs,
  onChange,
}: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { settings } = node;
  const prevLen = useRef(settings.questions.length);
  useEffect(() => {
    if (settings.questions.length > prevLen.current) {
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(".summary-item[data-open]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      });
    }
    prevLen.current = settings.questions.length;
  }, [settings.questions.length]);
  const setQuestions = (questions: readonly HumanQuestion[]) =>
    onChange({ ...node, settings: { ...settings, questions: [...questions] } });
  const removeQuestion = (at: number) => {
    setQuestions(settings.questions.filter((_, i) => i !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
  };
  const setMessage = (message: string) => onChange({ ...node, settings: { ...settings, message } });
  const rows = reviewRows(node.id, ports.inputs, wires);
  return (
    <>
      <Section
        title="Message"
        action={<ExpandableText label="Message" value={settings.message} onChange={setMessage} />}
      >
        <PromptEditor
          label="Message"
          value={settings.message}
          insertable={wiredNames(ports.inputs, sources)}
          missing={missingNames(ports.inputs, sources)}
          problem={fieldProblem(problems, node.id, ["settings", "message"])}
          onChange={setMessage}
        />
      </Section>
      <Section
        title="Data to review"
        hint="The reviewer sees each value below and can edit it. A reviewer can also reject."
      >
        {rows.length === 0 ? (
          <p className="muted">Connect a wire to Human to put its data in the review form.</p>
        ) : (
          <WiredRows items={rows} sources={sources} labelOf={labelOf} />
        )}
      </Section>
      {inputs}
      <Section
        title="Extra questions"
        hint="Questions to ask besides the data. Each answer is an output."
        action={
          <IconTip
            icon="plus"
            label="Add question"
            onClick={() => {
              setQuestions([
                ...settings.questions,
                freshQuestion(settings.questions, ports.inputs),
              ]);
              setOpenIndex(settings.questions.length);
            }}
          />
        }
      >
        {settings.questions.length === 0 ? (
          <p className="muted">No extra questions.</p>
        ) : (
          <div className="summary-list" ref={listRef}>
            {settings.questions.map((question, at) => (
              <QuestionRow
                // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
                key={at}
                question={question}
                at={at}
                open={openIndex === at}
                taken={questionNameTaken(settings.questions, ports.inputs, at, question.name)}
                onToggle={() => setOpenIndex(openIndex === at ? null : at)}
                onChange={(next) =>
                  setQuestions(settings.questions.map((q, i) => (i === at ? next : q)))
                }
                onRemove={() => removeQuestion(at)}
              />
            ))}
          </div>
        )}
      </Section>
    </>
  );
}
