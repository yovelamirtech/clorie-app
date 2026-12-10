import {useEffect, useState} from "react";
import {PROVIDER} from "./ai";
import {Gear} from "./components/Icons";
import {InstallBanner} from "./components/InstallBanner";
import {useAddFlow} from "./hooks/addFlow";
import {useMealClassifier} from "./hooks/mealClassifier";
import {useSuggestFlow} from "./hooks/suggestFlow";
import {LibraryScreen} from "./screens/LibraryScreen";
import {Onboarding} from "./screens/Onboarding";
import {SettingsScreen} from "./screens/SettingsScreen";
import {TodayScreen} from "./screens/TodayScreen";
import {WeekScreen} from "./screens/WeekScreen";
import {StoreProvider, useStore} from "./store/store";
import type {Tab} from "./types";
import {addDays, todayKey} from "./utils/dates";

const TABS: {id: Tab; label: string}[] = [
  {id: "today", label: "היום"},
  {id: "week", label: "שבוע"},
  {id: "library", label: "מאגר"},
];

/** Keep the bottom composer above the iOS keyboard: expose the covered height as --kb. */
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // offsetTop goes negative while iOS bounces the page past its top; that isn't keyboard.
      const covered = Math.max(
        0,
        window.innerHeight - vv.height - Math.max(0, vv.offsetTop),
      );
      document.documentElement.style.setProperty("--kb", `${covered}px`);
      document.documentElement.classList.toggle("kb-open", covered > 80);
    };
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
}

/** Re-render when the calendar day changes (app left open overnight, or resumed next morning). */
function useToday() {
  const [today, setToday] = useState(todayKey());
  useEffect(() => {
    const check = () => setToday(todayKey());
    const id = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

function Shell() {
  const {settings} = useStore();
  const [tab, setTab] = useState<Tab>("today");
  const today = useToday();
  // null = follow "today", so the main screen rolls over at midnight. A past day, or tomorrow (to plan ahead).
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const date =
    pickedDate && (pickedDate < today || pickedDate === addDays(today, 1))
      ? pickedDate
      : today;
  const flow = useAddFlow();
  const classifier = useMealClassifier();
  const suggest = useSuggestFlow();
  useKeyboardInset();

  if (!settings.onboardingDone) return <Onboarding />;

  const setDate = (d: string) => setPickedDate(d === today ? null : d);

  return (
    <div className="app max-w-[600px] mx-auto min-h-[100dvh]">
      <header className="sticky top-0 z-10 flex items-center gap-2 pt-[calc(env(safe-area-inset-top)+8px)] pr-[max(16px,env(safe-area-inset-right))] pb-2 pl-[max(16px,env(safe-area-inset-left))] bg-[color-mix(in_srgb,var(--bg)_88%,transparent)] backdrop-blur-md">
        <nav
          className="flex-1 flex gap-1 p-[3px] bg-surface-2 rounded-xl"
          aria-label="ניווט"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`flex-1 border-0 bg-transparent py-[7px] rounded-[9px] text-muted font-medium cursor-pointer ${tab === t.id ? "bg-surface text-text shadow-app" : ""}`}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => {
                // Tapping "היום" again goes back to today from any day.
                if (t.id === "today" && tab === "today") setDate(today);
                setTab(t.id);
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <button
          className={`inline-grid place-items-center w-10 h-10 border-0 rounded-xl bg-transparent text-muted cursor-pointer shrink-0 disabled:opacity-30 disabled:cursor-default ${tab === "settings" ? "text-accent-strong bg-accent-soft" : ""}`}
          aria-label="הגדרות"
          onClick={() => setTab("settings")}
        >
          <Gear />
        </button>
      </header>
      {!settings.apiKey && tab !== "settings" && (
        <div className="flex items-start gap-2 mx-4 mt-1 mb-2 px-3 py-2.5 rounded-xl bg-accent-soft text-[0.875rem]">
          <span className="flex-1">
            כדי לחשב קלוריות צריך {PROVIDER.keyLabel} (חינמי).{" "}
            <button
              className="border-0 bg-transparent p-0 text-accent-strong underline cursor-pointer"
              onClick={() => setTab("settings")}
            >
              להגדרות
            </button>
          </span>
        </div>
      )}
      <InstallBanner />
      <main className="px-0 pr-[max(16px,env(safe-area-inset-right))] pl-[max(16px,env(safe-area-inset-left))]">
        {tab === "today" && (
          <TodayScreen
            date={date}
            onDateChange={setDate}
            flow={flow}
            suggest={suggest}
          />
        )}
        {tab === "week" && (
          <WeekScreen
            onOpenDay={(d) => {
              setDate(d);
              setTab("today");
            }}
          />
        )}
        {tab === "library" && <LibraryScreen classifier={classifier} />}
        {tab === "settings" && <SettingsScreen />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
