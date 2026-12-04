import { strings } from "../../strings";

type AssistantLauncherProps = {
  onClick: () => void;
};

export function AssistantLauncher({ onClick }: AssistantLauncherProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={strings.assistant.launcherLabel}
      className="fixed bottom-6 right-6 z-40 flex items-center gap-2 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-text shadow-lg transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <span aria-hidden="true" className="text-lg">
        ✦
      </span>
      {strings.assistant.launcher}
    </button>
  );
}
