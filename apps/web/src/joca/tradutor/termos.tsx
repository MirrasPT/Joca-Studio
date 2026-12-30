import {
  EMPTY_TERM,
  type JocaTermDraft,
  termOfDraft,
  withoutTerm,
  withTerm,
} from "@t3tools/client-runtime/state/joca-compositor";
import {
  JOCA_TERM_MEANING_MAX,
  JOCA_TERM_TEXT_MAX,
  JOCA_TERMS_MAX,
  JOCA_TRANSLATOR_INSTRUCTIONS_MAX,
  type JocaTranslatorTerm,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";

export function Instructions({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const gt = useGT();
  const title = gt`Your instructions`;
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <SettingsRow
      id="tradutor-instrucoes"
      title={title}
      description={gt`How you want requests written and explained.`}
    >
      <div className="mt-3 pb-2">
        <Textarea
          value={draft ?? value}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            setDraft(null);
            if (draft !== null && draft.trim() !== value) onChange(draft.trim());
          }}
          rows={3}
          maxLength={JOCA_TRANSLATOR_INSTRUCTIONS_MAX}
          aria-label={title}
          placeholder={gt`For example: explain it as you would to a designer, and avoid server jargon.`}
        />
      </div>
    </SettingsRow>
  );
}

/** The person's own vocabulary. It follows them between machines, and their chats edit it too. */
export function Terms({
  terms,
  onChange,
}: {
  terms: ReadonlyArray<JocaTranslatorTerm>;
  onChange: (next: ReadonlyArray<JocaTranslatorTerm>) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<JocaTermDraft>(EMPTY_TERM);
  const [editing, setEditing] = useState<string | null>(null);
  const made = termOfDraft(draft);
  const next = made && withTerm(terms, made, editing);
  const ready = next !== null && next.length <= JOCA_TERMS_MAX;
  const clear = () => {
    setDraft(EMPTY_TERM);
    setEditing(null);
  };
  const field = (key: keyof JocaTermDraft, label: string, max: number) => (
    <Input
      value={draft[key]}
      maxLength={max}
      aria-label={label}
      placeholder={label}
      onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
    />
  );
  return (
    <SettingsRow
      id="tradutor-termos"
      title={gt`Your terms`}
      description={gt`What you call things and their technical name. Your chats and assistants can add and improve them too.`}
    >
      <form
        className="mt-3 flex flex-col gap-2 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          onChange(next);
          clear();
        }}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {field("said", gt`How I say it`, JOCA_TERM_TEXT_MAX)}
          {field("term", gt`Technical term`, JOCA_TERM_TEXT_MAX)}
        </div>
        {field("meaning", gt`Explanation (optional)`, JOCA_TERM_MEANING_MAX)}
        <div className="flex justify-end gap-2">
          {editing !== null && (
            <Button type="button" variant="outline" onClick={clear}>{gt`Cancel`}</Button>
          )}
          <Button type="submit" variant="outline" disabled={!ready}>
            {editing === null ? gt`Add term` : gt`Save term`}
          </Button>
        </div>
      </form>
      {terms.length > 0 && (
        <ul className="flex max-h-96 flex-col overflow-y-auto pb-2">
          {terms.map((item) => (
            <li key={item.said} className="flex items-center gap-2 py-1.5 text-sm">
              <div className="min-w-0 flex-1 wrap-anywhere" data-joca-sem-traducao>
                <bdi>{item.said}</bdi> → <bdi className="font-medium">{item.term}</bdi>
                {item.meaning && (
                  <bdi className="block text-xs text-muted-foreground">{item.meaning}</bdi>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={gt`Edit the term ${{ said: item.said }}`}
                onClick={() => {
                  setDraft({ ...EMPTY_TERM, ...item });
                  setEditing(item.said);
                }}
              >
                {gt`Edit`}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={gt`Delete the term ${{ said: item.said }}`}
                onClick={() => {
                  onChange(withoutTerm(terms, item.said));
                  if (editing === item.said) clear();
                }}
              >
                {gt`Delete`}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
