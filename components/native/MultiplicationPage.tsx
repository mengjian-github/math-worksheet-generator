import { SiteFooter, SiteHeader } from '@/components/site/SiteChrome';
import { HeroTool, Points, Section } from '@/components/Layout';
import { uiStringsFor } from '@/lib/ui-strings';
import { generateWorksheet, type WorksheetConfig, type Problem } from '@/lib/worksheet-engine';
import WorksheetTool from './WorksheetTool';
import { CopyText } from './CopyText';
import type { NativeRouteProps } from './registry';

// Stable worked examples, independent of each visitor's randomly generated quiz.
const preset: WorksheetConfig = { grade: '3', operation: 'multiplication', difficulty: 'easy', count: 10, paper: 'a4' };
function check(problem: Problem) {
  const expression = problem.expression.replace(/\s*=$/, '');
  const [groups, size] = expression.split(' × ').map(Number);
  const sum = Array(groups).fill(size).join(' + ');
  return { expression, addition: `${sum} = ${groups * size}` };
}
const before = generateWorksheet(preset, 178);
const after = generateWorksheet(preset, 179);
const changed = after.findIndex((problem, i) => problem.answer !== before[i].answer);
const values: Record<string, string | number> = {
  shuffle_check_number: changed + 1,
  shuffle_before_problem: check(before[changed]).expression,
  shuffle_after_problem: check(after[changed]).expression,
  shuffle_after_key: after[changed].answer,
  shuffle_independent_check: check(after[changed]).addition,
};
before.slice(0, 2).forEach((problem, i) => {
  const prefix = `default_check_${i + 1}_`;
  values[prefix + 'number'] = i + 1;
  values[prefix + 'problem'] = check(problem).expression;
  values[prefix + 'key'] = problem.answer;
  values[prefix + 'repeated_addition'] = check(problem).addition;
});
function fill(text: string) {
  return text.replace(/{{(\w+)}}/g, (_, key) => String(values[key]));
}

export default function MultiplicationPage({ route, config, content }: NativeRouteProps) {
  const strings = uiStringsFor(config.language || 'en');
  return <>
    <SiteHeader config={config} route={route} />
    <main id="main-content">
      <div className="site-shell" id="generator">
        <section id="worksheet" data-operation="generate" aria-label={content.title}>
          <HeroTool title={content.h1} intro={content.heroText}>
            <WorksheetTool strings={strings} />
          </HeroTool>
        </section>
        <div className="home-sections">
          {content.sections.map((section, index) => <Section key={section.id} id={section.id} title={section.title} band={index % 2 === 1} className="home-section">
            {fill(section.body).split(/ (?=Use the worksheet|For a review|The two checks|Print the new key)/).map((text, i) =>
              text.includes('**Generate**') ? <p key={i} className="copy-paragraph">{text.split('**Generate**')[0]}<strong>Generate</strong>{text.split('**Generate**')[1]}</p> : <CopyText key={i} text={text} />)}
            {section.items?.length ? <Points items={section.items.map(item => ({ title: fill(item.title), text: fill(item.body) }))} /> : null}
            {section.id === 'make-another-worksheet' ? <a href="/pricing/">Pricing</a> : null}
          </Section>)}
        </div>
      </div>
    </main>
    <SiteFooter config={config} />
  </>;
}
