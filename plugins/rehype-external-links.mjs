// 본문의 바깥 링크를 새 탭으로 연다.
//
// 글을 읽다 참고 링크를 누르면 읽던 자리를 잃는다. 돌아오려면 뒤로 가기를 눌러야 하고,
// 긴 글이면 읽던 위치도 잃는다. 바깥으로 나가는 링크만 새 탭으로 열어 그걸 막는다.
//
// `rel` 은 반드시 같이 붙인다. `target="_blank"` 만 두면 열린 쪽이 `window.opener` 로
// 원래 탭을 건드릴 수 있고(탭내빙), 리퍼러로 어느 글에서 왔는지도 함께 나간다.
//
// 내부 링크(`/posts/...`)와 앵커(`#...`), `mailto:` 같은 것은 건드리지 않는다.

/** @param {{ site?: string }} options 내 사이트 주소 — 이 주소로 가는 링크는 내부로 본다 */
export default function rehypeExternalLinks(options = {}) {
  let 내도메인 = '';
  try {
    내도메인 = options.site ? new URL(options.site).hostname : '';
  } catch {
    내도메인 = '';
  }

  const 바깥인가 = (href) => {
    if (!href || !/^https?:\/\//i.test(href)) return false;
    try {
      return new URL(href).hostname !== 내도메인;
    } catch {
      return false;
    }
  };

  return (tree) => {
    const 걷기 = (node) => {
      if (node.type === 'element' && node.tagName === 'a') {
        const p = node.properties ?? (node.properties = {});
        if (바깥인가(p.href) && !p.target) {
          p.target = '_blank';
          p.rel = ['noopener', 'noreferrer'];
        }
      }
      for (const child of node.children ?? []) 걷기(child);
    };
    걷기(tree);
  };
}
