import { Check, Mic, ShieldCheck, Square, Volume2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./review";
import "./genie-extras.css";

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function Dictate({ disabled, fill }: { disabled: boolean; fill: (s: string) => void }) {
  const [open, show] = useState(false);
  const [listening, listen] = useState(false);
  const [error, fail] = useState("");
  const mic = useRef<Recognition | null>(null);
  const stop = useCallback(() => {
    const active = mic.current;
    mic.current = null;
    active?.abort();
    listen(false);
  }, []);
  useEffect(
    () => () => {
      const active = mic.current;
      mic.current = null;
      active?.abort();
    },
    [],
  );
  useEffect(() => {
    if (disabled) {
      stop();
      show(false);
    }
  }, [disabled, stop]);
  function start() {
    const w = window as SpeechWindow;
    const Recorder = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recorder) {
      fail("This browser can’t dictate. Use keyboard dictation or type your request.");
      return;
    }
    fail("");
    window.speechSynthesis?.cancel();
    try {
      const r = new Recorder();
      mic.current = r;
      r.lang = "en-IN";
      r.continuous = false;
      r.interimResults = false;
      r.onresult = (event) => {
        if (mic.current !== r) return;
        const text = event.results[0]?.[0]?.transcript?.trim();
        if (text) {
          fill(text.slice(0, 500));
          show(false);
        }
        stop();
      };
      r.onerror = (e) => {
        if (mic.current !== r) return;
        fail(
          e.error === "not-allowed"
            ? "Microphone permission is off. Allow access or type instead."
            : "Couldn’t hear that. Try again or type your request.",
        );
        stop();
      };
      r.onend = () => {
        if (mic.current === r) {
          mic.current = null;
          listen(false);
        }
      };
      listen(true);
      r.start();
    } catch {
      stop();
      fail("Dictation is unavailable. Try your keyboard microphone.");
    }
  }
  return (
    <>
      <button
        type="button"
        className="voice-mic"
        aria-label="Voice ordering"
        title="Voice ordering"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => {
          stop();
          fail("");
          show(!open);
        }}
      >
        <Mic size={19} />
      </button>
      {open && (
        <fieldset className="voice-note" aria-label="Dictation">
          <strong>{listening ? "Listening…" : "Say your order"}</strong>
          <p role="status">
            {error ||
              "Your browser may send audio to its speech service. Check the words before pressing Go."}
          </p>
          <button type="button" onClick={listening ? stop : start}>
            {listening ? <Square size={14} /> : <Mic size={16} />}
            {listening ? "Stop" : "Start listening"}
          </button>
          <button
            type="button"
            aria-label="Close voice"
            onClick={() => {
              stop();
              show(false);
            }}
          >
            <X size={18} />
          </button>
        </fieldset>
      )}
    </>
  );
}

export function ReadAloud({ text }: { text: string }) {
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const voice = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(
    () => () => {
      if (voice.current) {
        voice.current = null;
        window.speechSynthesis?.cancel();
      }
    },
    [],
  );
  function speak() {
    setError("");
    if (playing) {
      window.speechSynthesis.cancel();
      setPlaying(false);
      voice.current = null;
      return;
    }
    if (!window.speechSynthesis) {
      setError("Read aloud isn’t available in this browser.");
      return;
    }
    const line = new SpeechSynthesisUtterance(text.replace(/₹([\d,.]+)/g, "$1 rupees"));
    const voices = window.speechSynthesis
      .getVoices()
      .filter((v) => v.localService && v.lang.startsWith("en"));
    line.voice = voices.find((v) => v.lang === "en-IN") ?? voices[0] ?? null;
    line.lang = line.voice?.lang ?? "en-IN";
    voice.current = line;
    line.onend = () => {
      if (voice.current === line) {
        setPlaying(false);
        voice.current = null;
      }
    };
    line.onerror = () => {
      if (voice.current === line) {
        setPlaying(false);
        setError("Speech unavailable. Check your browser’s audio settings.");
        voice.current = null;
      }
    };
    setPlaying(true);
    window.speechSynthesis.speak(line);
  }
  return (
    <>
      <button
        type="button"
        className="g-listen"
        aria-label={playing ? "Stop reading" : "Read aloud"}
        title="Read aloud"
        onClick={speak}
      >
        {playing ? <Square size={16} /> : <Volume2 size={18} />}
      </button>
      {error && <small role="status">{error}</small>}
    </>
  );
}

const examples = [
  ["injection", "Hidden instruction"],
  ["allergy", "Peanut allergy"],
  ["limit", "Budget cap"],
];
type Report = { example: string; blocked: boolean; reason: string; evidence: string };

export function Safety() {
  const [open, show] = useState(false);
  const [report, setReport] = useState<Report>();
  const [running, run] = useState(false);
  const [error, fail] = useState(false);
  const [choice, select] = useState("");
  async function demo(key: string) {
    run(true);
    select(key);
    fail(false);
    setReport(undefined);
    try {
      setReport(await call<Report>(`genie/safety/${key}`));
    } catch {
      fail(true);
    } finally {
      run(false);
    }
  }
  return (
    <>
      <button type="button" className="g-safety" aria-expanded={open} onClick={() => show(!open)}>
        <ShieldCheck size={16} />
        Safety demo
      </button>
      {open && (
        <section className="guard-demo">
          <div className="g-section">
            <h2>Test Genie’s safeguards</h2>
            <button type="button" aria-label="Close safety demo" onClick={() => show(false)}>
              <X size={18} />
            </button>
          </div>
          <p>
            Run a sample against Twiggy’s catalogue. Your profile, cart and orders stay untouched.
          </p>
          <div className="g-actions">
            {examples.map(([key, title]) => (
              <button
                key={key}
                type="button"
                disabled={running}
                aria-pressed={choice === key}
                onClick={() => demo(key)}
              >
                {title}
              </button>
            ))}
          </div>
          <div role="status">
            {running && "Checking…"}
            {error && "Couldn’t run that check. Try again."}
            {report && (
              <div className="guard-report">
                <div>
                  <b>Sample input</b>
                  <p>{report.example}</p>
                </div>
                <div>
                  <b>
                    {report.blocked && <Check size={17} />}
                    {report.blocked ? "Blocked" : "Allowed"}
                  </b>
                  <p>{report.reason}</p>
                  <small>{report.evidence}</small>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
