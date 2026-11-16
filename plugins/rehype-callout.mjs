// 인용구를 강조 상자로 바꾼다.
//
//   > [!NOTE]
//   > 이 글의 숫자는 2026-11-14 측정분이다.
//
// GitHub 가 쓰는 문법이라 옵시디언·GitHub 에서도 그대로 보인다. 글 파일을 다른
// 도구로 옮겨도 깨지지 않고, 이 플러그인이 없으면 그냥 인용구로 나온다.
//
// 아이콘은 `currentColor` 로 그려서 종류별 색을 따라간다. 선 굵기와 크기는
// 블로그의 다른 아이콘과 같은 규격(viewBox 20 · 20px · stroke 2)이다.

const 종류 = {
  note: '참고',
  tip: '팁',
  important: '중요',
  warning: '주의',
  caution: '경고',
};

// 20×20 격자에 그린다. 선은 짝수라 픽셀 경계에 떨어진다
const 아이콘 = {
  // 원 안의 i — 점을 채운 원으로 찍어야 획과 구별된다. 선으로 그리면 짧은 막대로 보인다
  note: [
    { tag: 'circle', props: { cx: 10, cy: 10, r: 8 } },
    { tag: 'circle', props: { cx: 10, cy: 6.4, r: 1, fill: 'currentColor', stroke: 'none' } },
    { tag: 'path', props: { d: 'M10 9.4v4.6' } },
  ],
  // 전구
  tip: [
    { tag: 'path', props: { d: 'M7 12a5 5 0 1 1 6 0v2H7v-2zM8 17h4' } },
  ],
  // 북마크 — 경고(삼각형)와 겹치지 않게 모양 자체를 달리했다
  important: [
    { tag: 'path', props: { d: 'M6 3h8v14l-4-3.2L6 17z' } },
  ],
  // 삼각형 안의 느낌표
  warning: [
    { tag: 'path', props: { d: 'M10 2.5l7.5 13.5H2.5L10 2.5z' } },
    { tag: 'path', props: { d: 'M10 7.6v3.6' } },
    { tag: 'circle', props: { cx: 10, cy: 13.6, r: 1, fill: 'currentColor', stroke: 'none' } },
  ],
  // 원 안의 ×
  caution: [
    { tag: 'circle', props: { cx: 10, cy: 10, r: 8 } },
    { tag: 'path', props: { d: 'M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6' } },
  ],
};
const el = (tagName, properties, children = []) => ({
  type: 'element', tagName, properties, children,
});

function 아이콘노드(kind) {
  return el('svg', {
    viewBox: '0 0 20 20', width: 20, height: 20,
    fill: 'none', stroke: 'currentColor', strokeWidth: 2,
    strokeLinecap: 'round', strokeLinejoin: 'round',
    className: ['co-icon'], ariaHidden: 'true',
  }, 아이콘[kind].map(({ tag, props }) => el(tag, props)));
}

const 표식 = /^\[!(note|tip|important|warning|caution)\][ \t]*\r?\n?/i;

export default function rehypeCallout() {
  return (tree) => {
    const 걷기 = (node) => {
      for (const child of node.children ?? []) {
        if (child.type === 'element' && child.tagName === 'blockquote') 바꾸기(child);
        걷기(child);
      }
    };
    걷기(tree);
  };
}

function 바꾸기(bq) {
  const 첫문단 = (bq.children ?? []).find(
    (c) => c.type === 'element' && c.tagName === 'p',
  );
  const 첫글 = 첫문단?.children?.[0];
  if (첫글?.type !== 'text') return;

  const m = 표식.exec(첫글.value);
  if (!m) return;
  const kind = m[1].toLowerCase();

  // 표식을 지운다. 그 줄만 있었으면 앞쪽 줄바꿈도 같이 치운다
  첫글.value = 첫글.value.slice(m[0].length);
  if (!첫글.value) 첫문단.children.shift();
  const 남은 = 첫문단.children[0];
  if (남은?.type === 'element' && 남은.tagName === 'br') 첫문단.children.shift();

  bq.properties = bq.properties ?? {};
  bq.properties.className = ['callout', `callout-${kind}`];
  // 읽어주는 쪽에도 종류를 알린다
  bq.properties['data-label'] = 종류[kind];

  bq.children = [
    아이콘노드(kind),
    el('div', { className: ['co-body'] }, bq.children),
  ];
}
