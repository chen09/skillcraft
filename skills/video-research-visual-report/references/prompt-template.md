# Reusable Prompt

用 $video-research-visual-report 处理这段音频、视频或逐字稿：

输入：[附件 / Library文件名 / 视频链接 / 逐字稿]

完成转写、摘要、真实性调查、原始信源和相关论文检索，制作这期节目的证据补充材料。生成多张有内容的图片并合成长图，不要只是把转写文字重新排成图片。

Optional parameters:

- Target audience: [general / expert / investor / developer / student / custom]
- Output language: [Chinese / English / bilingual]
- Output format: [auto / long image / multiple short images / PPT / text review / all]
- Visual style: [information report / magazine / educational / business analysis / minimal]
- Image route: [ChatGPT Images 2.5 signed-in Chrome / available image tool / no generated images]
- Screenshots: [allowed / not allowed / reference only]
- Rigor level: [normal / high / academic-ish]
- Use case: [social post / article / deck / internal research / custom]

Requirements:

1. Preserve machine-transcription and correction limits; do not invent timestamps.
2. Extract material claims and verify them against opened original sources.
3. Record supporting evidence, counterevidence, methods, source access and unresolved gaps.
4. Add relevant papers and explain both their findings and applicability limits.
5. Use the requested image route; do not silently substitute a version-unknown tool for Images 2.5.
6. Generate supporting illustrations, then typeset exact numbers and sources deterministically.
7. Review every panel, merge accepted images in order and check the long preview.
8. Deliver a concise verdict, source-linked audit, transcript, individual panels and final long image.
