import { useLabeller } from "@/i18n/labeller";
import { screenText } from "@/lib/screen-text";

/**
 * A template's description. A built-in template's is a sentence of the application (and so is its copy's, until someone
 * rewrites it): it is said in the reader's language. Anything a person typed is not a sentence `screenText` knows and is
 * shown exactly as typed.
 */
export function TemplateDescription({
  description,
  className,
}: {
  description: string;
  className?: string;
}) {
  const L = useLabeller();
  if (!description) return null;
  return (
    <p className={className} data-testid="template-description">
      {screenText(description, L)}
    </p>
  );
}
