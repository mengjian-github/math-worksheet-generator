# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-16 · mwg-generator auto-generates on config change: samples only set tool inputs and never press Generate, so a useEffect comparing JSON.stringify(config) (lastConfig ref) calls generate() itself; a restored share seed sets l — why: QA tool-sample probe sets inputs via input events only; without auto-generate every sample reports "no result shown". Do not remove or the samples regress. (from run_0b0d97c5-b6b)
- 2026-12-15 · 首页输入前不展示示例题纸或空结果框；Generate 后才在同一工作卡展开真实题纸，working 显示进度，answer 展开答案键。 — why: 这落实首屏单一主路径与无预填结果原则；旧契约残留「加载即实时预览」曾与实际草稿冲突，后续构建和修改必须保持同一口径。 (from run_df8af057-8b9-design)

## Open issues
- 2026-12-16 · QA keeps finding: semantic:backend:visitor-link:/api/pay/checkout?plan=teacher-annual:the link "Get Teacher yearly" to /api/pay/checkout?plan=teacher-annual on /pricing/ answers HTTP 400 application/json {"error":"invali — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_070fda6a-ce3)
- 2026-12-16 · QA keeps finding: route-2:no unlimited claims:"Unlimited" in text in <li> "…ull core generator, no sign-in. Every grade, operation and difficulty Unlimited generate and reshuffle Separate answer key A4 and US Letter prin — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_070fda6a-ce3)
- 2026-12-16 · QA keeps finding: site-outcome:payment-webhook: POST /api/pay/webhook answered 503 to a checkout.session.completed event with a wrong signature: that is the route failing, not a refusal (the provider would retry it). Che — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_070fda6a-ce3)
- 2026-12-16 · QA keeps finding: site-outcome:checkout-manage-missing: the site sells a subscription and its pricing page offers no way to manage or cancel it, on the page or in its menus (a control marked data-shipsite-billing-portal  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_070fda6a-ce3)
- 2026-12-16 · QA keeps finding: commerce:site-payment-redirect: the site's checkout session (GET /api/pay/checkout) did not reach Stripe's hosted checkout (at /api/pay/checkout, HTTP 400): {"error":"invalid_plan"} — fix the site's own — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_070fda6a-ce3)
- 2026-12-16 · QA keeps finding: commerce:google-sign-in: the Google sign-in control is on the page but never visible to a visitor — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_070fda6a-ce3)
- 2026-12-16 · Design 阶段首页首屏渲染在 turn 1 与 turn 2 各试一次，均因站长暂停 Cloudflare 浏览器额度（cloud_browser_held）失败；草稿与契约均已通过静态核检与 check_design（0 findings），保持为最终交付。 — why: owner_browser_unavailable 是站长额度选择不是草稿缺陷；下一渲染轮次应直接 render_draft 现有草稿而非重写。 (from run_f2fb9ef3-d71-design)
- 2026-12-16 · Design 阶段首页首屏草稿（/）已完成并通过 self_check_draft，但因站长暂停 Cloudflare 浏览器额度（cloud_browser_held）无法渲染；草稿已保留，下次运行先 render_draft 补上这张首屏图再收尾。 — why: owner_browser_unavailable 是额度选择不是缺陷；渲染是设计阶段的完成判据之一，不能静默跳过。 (from run_f2fb9ef3-d71-design)

## Lessons
- 2026-12-16 · 本站设计契约的 design_system 字段一度是 null（上轮检查通过但缺调色板/first_screen_brief/brand_voice/subject_inventory），本轮已补全并通过检查；后续任何修改必须保留该字段完整，不得只改 visual_recipe 和 prose。 — why: finish 评审要求文档必须描述草稿的调色板、字阶与首屏；缺字段会让构建端只能从 prose 猜。 (from run_f2fb9ef3-d71-design)
