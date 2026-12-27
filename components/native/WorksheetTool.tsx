"use client";

import { useEffect, useRef, useState } from "react";
import { generateWorksheet, type Difficulty, type Grade, type Operation, type Paper, type Problem, type WorksheetConfig } from "@/lib/worksheet-engine";
import { fill, type UiStrings } from "@/lib/ui-strings";

type Worksheet = { generatedHere?: boolean; config: WorksheetConfig; seed: number; problems: Problem[] };

type State = "idle" | "working" | "success" | "error";
const DEFAULTS: WorksheetConfig = { grade: "3", operation: "multiplication", difficulty: "easy", count: 10, paper: "a4" };
const sampleProblems = generateWorksheet(DEFAULTS, 178);
const grades: Grade[] = ["K", "1", "2", "3", "4", "5"];
const operations: Operation[] = ["mixed", "addition", "subtraction", "multiplication", "division"];
const difficulties: Difficulty[] = ["easy", "medium", "hard"];
const papers: Paper[] = ["a4", "letter"];

function operationLabel(value: Operation, s: UiStrings) {
  return s[`tool.operation${value[0].toUpperCase()}${value.slice(1)}` as keyof UiStrings];
}
function gradeLabel(value: Grade, s: UiStrings) {
  return value === "K" ? s["tool.gradeKindergarten"] : fill(s["tool.gradeNumber"], { n: value });
}
function difficultyLabel(value: Difficulty, s: UiStrings) {
  return s[`tool.difficulty${value[0].toUpperCase()}${value.slice(1)}` as keyof UiStrings];
}
function validConfig(config: WorksheetConfig): WorksheetConfig {
  return { ...config, count: Math.max(6, Math.min(60, Number.isFinite(config.count) ? Math.round(config.count) : DEFAULTS.count)) };
}

export default function WorksheetTool({ strings: s, initialConfig, lockOperation }: { strings: UiStrings; initialConfig?: Partial<WorksheetConfig>; lockOperation?: boolean }) {
  const initial = initialConfig ? validConfig({ ...DEFAULTS, ...initialConfig }) : DEFAULTS;
  const [config, setConfig] = useState<WorksheetConfig>(initial);
  const [state, setState] = useState<State>("idle");
  const [worksheet, setWorksheet] = useState<Worksheet | null>(null);
  const [showAnswers, setShowAnswers] = useState(false);
  const [sampleAnswers, setSampleAnswers] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const runRef = useRef(0);
  const resultRef = useRef<HTMLDivElement>(null);
  const requested = useRef(false);
  useEffect(() => {
    if (!showAnswers) return;
    const key = resultRef.current?.querySelector<HTMLElement>(".answer-key-strip");
    if (key && key.getBoundingClientRect().top + 100 > window.innerHeight) {
      key.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [showAnswers]);
  useEffect(() => {
    if (state === "working" || !requested.current) return;
    requested.current = false;
    const result = resultRef.current;
    if (result && result.getBoundingClientRect().top + 260 > window.innerHeight) {
      result.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [state, worksheet]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }
  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("s");
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as Partial<WorksheetConfig> & { seed?: number };
      const restored: WorksheetConfig = {
        grade: grades.includes(saved.grade as Grade) ? saved.grade as Grade : DEFAULTS.grade,
        operation: operations.includes(saved.operation as Operation) ? saved.operation as Operation : DEFAULTS.operation,
        difficulty: difficulties.includes(saved.difficulty as Difficulty) ? saved.difficulty as Difficulty : DEFAULTS.difficulty,
        paper: papers.includes(saved.paper as Paper) ? saved.paper as Paper : DEFAULTS.paper,
        count: Math.max(6, Math.min(60, Math.round(Number(saved.count)) || DEFAULTS.count))
      };
      setConfig(restored);
      lastConfig.current = JSON.stringify(restored);
      if (Number.isInteger(saved.seed)) {
        const problems = generateWorksheet(restored, saved.seed);
        setWorksheet({ config: restored, seed: saved.seed as number, problems });
        setState("success");
      }
    } catch { /* A malformed shared link leaves the normal generator usable. */ }
  }, []);

  const lastConfig = useRef<string>(JSON.stringify(initial));
  const configRef = useRef(config);
  configRef.current = config;
  useEffect(() => {
    document.documentElement.dataset.printPaper = config.paper;
  }, [config.paper]);

  // Any change to the settings produces the sheet for those settings at once.
  // A touch on an input that leaves every value at its default still owes a
  // sheet (a sample may set only default values), so track touches too.
  const touched = useRef(false);
  const worksheetRef = useRef(worksheet);
  worksheetRef.current = worksheet;
  useEffect(() => {
    const key = JSON.stringify(config);
    const changed = lastConfig.current !== key;
    lastConfig.current = key;
    if (!changed && (!touched.current || worksheetRef.current)) return;
    touched.current = false;
    generate();
  }, [config]);

  function update<K extends keyof WorksheetConfig>(key: K, value: WorksheetConfig[K]) {
    touched.current = true;
    setConfig((current) => ({ ...current, [key]: value }));
    setNotice("");
  }

  function generate() {
    const id = ++runRef.current;
    clearTimers();
    setState("working");
    setProgress(12);
    setNotice("");
    setShowAnswers(false);
    timers.current.push(setTimeout(() => setProgress(58), 110));
    timers.current.push(setTimeout(() => {
      if (id !== runRef.current) return;
      try {
        const seed = Math.floor(Math.random() * 0xffffffff) >>> 0;
        const cfg = validConfig(configRef.current);
        const next: Worksheet = { generatedHere: true, config: cfg, seed, problems: generateWorksheet(cfg, seed) };
        setWorksheet(next);
        setProgress(100);
        setState("success");
      } catch {
        setState("error");
        setProgress(0);
      }
    }, 240));
  }

  async function copyShare() {
    if (!worksheet) return;
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "worksheet";
    url.searchParams.set("s", JSON.stringify({ ...worksheet.config, seed: worksheet.seed }));
    try {
      await navigator.clipboard.writeText(url.toString());
      setNotice(s["tool.shareCopied"]);
    } catch {
      setNotice(s["tool.shareFailed"]);
    }
  }

  const label = state === "working" ? s["tool.generating"] : worksheet ? s["tool.newSet"] : state === "error" ? s["tool.retry"] : s["tool.generate"];
  const visibleWorksheet = worksheet && state === "success" ? worksheet : null;

  return <div className="ss-tool" id="worksheet-tool" data-capability="mwg-generator" data-operation="generate" data-state={state} data-error={state === "error" ? s["tool.errorReason"] : undefined} data-task-reason={state === "error" ? s["tool.errorReason"] : undefined}>
    <p className="sheet-intro">Print the questions alone or include an answer key on a separate page.</p>
    <div className="ss-controls">
      <div className="control-grid">
        <label className="bus-field">
          <span className="field-label">{s["tool.grade"]}</span>
          <span className="ss-select-wrap">
            <select aria-label={s["tool.grade"]} data-tool-input="grade" value={config.grade === "K" ? "grade-k" : `grade-${config.grade}`} onChange={(event) => update("grade", event.target.value === "grade-k" ? "K" : event.target.value.replace("grade-", "") as Grade)}>
              {grades.map((grade) => <option key={grade} value={grade === "K" ? "grade-k" : `grade-${grade}`}>{gradeLabel(grade, s)}</option>)}
            </select>
          </span>
        </label>
        {!lockOperation ? <label className="bus-field">
          <span className="field-label">{s["tool.operation"]}</span>
          <span className="ss-select-wrap">
            <select aria-label={s["tool.operation"]} data-tool-input="operations" value={config.operation} onChange={(event) => update("operation", event.target.value as Operation)}>
              {operations.map((operation) => <option key={operation} value={operation}>{operationLabel(operation, s)}</option>)}
            </select>
          </span>
        </label> : null}
        <label className="bus-field">
          <span className="field-label">{s["tool.count"]}</span>
          <span className="ss-select-wrap">
            <select aria-label={s["tool.count"]} data-tool-input="questions" value={String(config.count)} onChange={(event) => update("count", Number(event.target.value))}>
              {Array.from(new Set(["10", "20", "30", "40", String(config.count)])).sort((a,b) => Number(a) - Number(b)).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </span>
        </label>
      </div>
      <details className="ss-tool-more">
        <summary>{s["tool.moreOptions"]}</summary>
        <div className="more-grid">
          <label>
            <span className="field-label">{s["tool.difficulty"]}</span>
            <span className="ss-select-wrap">
              <select aria-label={s["tool.difficulty"]} data-tool-input="difficulty" value={config.difficulty} onChange={(event) => update("difficulty", event.target.value as Difficulty)}>
                {difficulties.map((difficulty) => <option key={difficulty} value={difficulty}>{difficultyLabel(difficulty, s)}</option>)}
              </select>
            </span>
          </label>
          <label>
            <span className="field-label">{s["tool.paper"]}</span>
            <span className="ss-select-wrap">
              <select aria-label={s["tool.paper"]} data-tool-input="paper" value={config.paper === "letter" ? "us-letter" : config.paper} onChange={(event) => update("paper", event.target.value === "us-letter" ? "letter" : event.target.value as Paper)}>
                {papers.map((paper) => <option key={paper} value={paper === "letter" ? "us-letter" : paper}>{paper === "a4" ? s["tool.paperA4"] : s["tool.paperLetter"]}</option>)}
              </select>
            </span>
          </label>
        </div>
      </details>
      <button type="button" className="ss-primary generate-button" data-tool-primary="generate" onClick={() => { requested.current = true; generate(); }} disabled={state === "working"} aria-busy={state === "working"}>{label}<span aria-hidden="true">→</span></button>
      <div className="bench-status" role="status" aria-live="polite">
        {state === "working" ? <div className="working-status">
          <div className="progress-line"><strong>{s["tool.progress"]}</strong><span>{progress}%</span></div>
          <div className="progress-track" role="progressbar" aria-label={s["tool.progress"]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
          <p>{s["tool.progressHint"]}</p>
        </div> : state === "error" ? <p className="error-text">{s["tool.error"]}</p> : null}
      </div>
    </div>

    {state === "idle" && <section className="worksheet-sample" data-shipsite-proof="sample" aria-label="Sample worksheet">
      <div className="sample-label"><strong>Sample worksheet</strong><span>{fill(s["tool.problemCount"], { count: sampleProblems.length })} · {s["tool.paperA4"]}</span></div>
      <article className="sheet-preview">
        <header className="sheet-head"><h2>{operationLabel(DEFAULTS.operation, s)} practice</h2><div className="student-fields"><span>{s["tool.studentName"]} ______________</span></div></header>
        <ol className="problem-grid">{sampleProblems.map((problem) => <li key={problem.expression}><span className="problem-expression">{problem.expression}</span><span className="answer-blank" /></li>)}</ol>
      </article>
      <p className="sample-check">Check the same number on both pages: question 7 is {sampleProblems[6].expression} {sampleProblems[6].answer}, so answer 7 must be {sampleProblems[6].answer}. Teachers: after you shuffle, save or print the matching new answer key with the new question sheet.</p>
      <div className="sample-verify">
        <button type="button" className="ss-secondary" aria-expanded={sampleAnswers} onClick={() => setSampleAnswers((value) => !value)}>{sampleAnswers ? s["tool.sampleAnswersHide"] : s["tool.sampleAnswersShow"]}</button>
        <p>{s["tool.sampleVerifyHint"]}</p>
      </div>
      <section className="answer-key-strip sample-answer-key" aria-label={s["tool.sampleAnswerKey"]} hidden={!sampleAnswers}>
        <div className="key-heading"><h3>{s["tool.sampleAnswerKey"]}</h3></div>
        <ol>{sampleProblems.map((problem, index) => <li key={`sample-answer-${index}`} data-answer={problem.answer} aria-label={fill(s["tool.answerNumber"], { n: index + 1 })}><span>{index + 1}.</span> <strong>{problem.answer}</strong></li>)}</ol>
      </section>
    </section>}
    {visibleWorksheet ? <div ref={resultRef} className={`worksheet-result${showAnswers ? " show-answers" : ""}`} data-state="success" data-tool-output="">
      <div className="result-actions no-print">
        <button className="ss-secondary" type="button" data-tool-action="answers" aria-expanded={showAnswers} onClick={() => setShowAnswers((value) => !value)}>{showAnswers ? s["tool.hideAnswers"] : s["tool.showAnswers"]}</button>
        <button className="ss-quiet" type="button" data-tool-action="print" data-shipsite-export="print" aria-describedby="worksheet-print-scope" onClick={() => window.print()}>{s["tool.print"]}</button>
        <button className="ss-quiet" type="button" data-tool-action="share" onClick={copyShare}>{s["tool.copyShare"]}</button>
        {visibleWorksheet.generatedHere ? <span className="feedback-invite no-print" data-shipsite-review-prompt="result">{s["tool.feedbackInvite"]} <a href="/contact/">{s["tool.feedbackLink"]}</a></span> : null}
      </div>
      <p id="worksheet-print-scope" className="no-print" role="status" style={{ margin: 0, textAlign: "center", fontSize: "0.9375rem", lineHeight: 1.5 }}>
        {showAnswers
          ? "The answer key will print on a separate page."
          : <>Only questions will print. Select <strong>{s["tool.showAnswers"]}</strong> to include answers on a separate page.</>}
      </p>
      {notice ? <p className="share-notice no-print" role="status">{notice}</p> : null}
      <article className="sheet-preview" data-paper={visibleWorksheet.config.paper} aria-label={s["tool.result"]}>
        <header className="sheet-head">
          <div><h2>{s["tool.worksheetTitle"]}</h2><p>{s["tool.directions"]}</p></div>
          <div className="student-fields"><span>{s["tool.studentName"]} __________</span><span>{s["tool.studentDate"]} __________</span></div>
        </header>
        <p className="sheet-meta">{fill(s["tool.problemCount"], { count: visibleWorksheet.problems.length })} · {gradeLabel(visibleWorksheet.config.grade, s)} · {operationLabel(visibleWorksheet.config.operation, s)} · {visibleWorksheet.config.paper === "a4" ? s["tool.paperA4"] : s["tool.paperLetter"]}</p>
        <ol className="problem-grid">
          {visibleWorksheet.problems.map((problem, index) => <li key={`${visibleWorksheet.seed}-${index}`} data-problem data-answer={problem.answer}><span className="problem-expression">{problem.expression}</span><span className="answer-blank" /></li>)}
        </ol>
        <p className="sheet-guarantees">{s["tool.uniqueHint"]}</p>
      </article>
      <section className="answer-key-strip" aria-label={s["tool.answerKey"]} hidden={!showAnswers}>
        <div className="key-heading">
          <h3>{s["tool.answerKey"]}</h3>
          <button type="button" className="no-print" onClick={() => resultRef.current?.scrollIntoView({ block: "start", behavior: "instant" })}>Back to worksheet</button>
        </div>
        <ol>{visibleWorksheet.problems.map((problem, index) => <li key={`${visibleWorksheet.seed}-answer-${index}`} data-answer={problem.answer} aria-label={fill(s["tool.answerNumber"], { n: index + 1 })}><span>{index + 1}.</span> <strong>{problem.answer}</strong></li>)}</ol>
      </section>
    </div> : null}
  </div>;
}

export { WorksheetTool };
