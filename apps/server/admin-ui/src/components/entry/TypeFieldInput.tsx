// SPDX-License-Identifier: MIT
import MediaImageField from "../MediaImageField";
import { useT } from "../../i18n/I18nProvider";
import type { ContentTypeField } from "./entry-data";

/** A stored field value as text for an input. */
function fieldValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

export function TypeFieldInput({
  field,
  value,
  onChange,
}: {
  field: ContentTypeField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { t } = useT();
  const id = `jf-cf-${field.key}`;
  const current = fieldValue(value);

  if (field.type === "boolean") {
    return (
      <label className="jf-row" style={{ gap: "0.5rem" }}>
        <input
          id={id}
          type="checkbox"
          checked={value === true || value === "true" || value === 1}
          onChange={(e) => onChange(e.target.checked)}
        />
        {field.label}
        {field.required ? " *" : ""}
      </label>
    );
  }

  if (field.type === "media") {
    return (
      <MediaImageField
        id={id}
        label={`${field.label}${field.required ? " *" : ""}`}
        value={current}
        onChange={onChange}
      />
    );
  }

  if (field.type === "select") {
    return (
      <div className="jf-field">
        <label className="jf-field__label" htmlFor={id}>
          {field.label}
          {field.required ? " *" : ""}
        </label>
        <select
          id={id}
          className="jf-input"
          value={current}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t("ui.contentEditPage.select")}</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (field.type === "textarea" || field.type === "richtext") {
    return (
      <div className="jf-field">
        <label className="jf-field__label" htmlFor={id}>
          {field.label}
          {field.required ? " *" : ""}
        </label>
        <textarea
          id={id}
          className="jf-input"
          rows={4}
          value={current}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  return (
    <div className="jf-field">
      <label className="jf-field__label" htmlFor={id}>
        {field.label}
        {field.required ? " *" : ""}
      </label>
      <input
        id={id}
        className="jf-input"
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        value={current}
        onChange={(e) =>
          onChange(field.type === "number" ? Number(e.target.value) : e.target.value)
        }
      />
    </div>
  );
}
