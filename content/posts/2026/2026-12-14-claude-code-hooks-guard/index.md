---
title: Claude Code 가 자꾸 어기는 걸 훅으로 막기
author: keencho
date: 2026-12-14 20:40:00 +0900
categories: [AI]
tags: [AI, Claude Code, Git]
mermaid: true
---

Claude Code 를 하루 종일 붙여 쓴다. 쓰다 보면 매번 같은 걸 또 말하게 된다.

- 한국어로 답하라고 했는데 중간 진행 멘트가 영어로 나온다
- 서브에이전트를 부를 때 모델을 안 정한다. 안 정하면 지금 모델을 그대로 쓰니까, 단순 검색을 제일 비싼 모델이 한다
- 코드를 고쳐 놓고 "완료했습니다" 로 끝낸다. 고친 함수를 부르는 다른 곳은 안 본다
- 커밋에 `Co-Authored-By: Claude ...` 를 붙인다. 메시지 머리말(`feat:`, `fix:`)도 빼먹는다

전부 `CLAUDE.md` 에 적어 둔 것들이다. 그래도 어긴다. 대화가 길어지면 앞에 적힌 규칙은 흐려진다. **적어 두는 걸로는 안 되는 건 기계로 막기로 했다.**

## **규칙과 훅의 차이**
`CLAUDE.md` 는 부탁이다. 모델이 읽고 따르려고 노력한다. 훅은 Claude Code 가 **도구를 쓰기 직전이나 답을 끝내려는 순간에 내 스크립트를 실행**하고, 그 결과로 진행을 막을 수 있다. 모델이 잊어도 훅은 안 잊는다.

쓴 건 두 시점이다.

| 시점 | 언제 | 막는 방법 |
|---|---|---|
| `PreToolUse` | 도구를 부르기 직전 | 스크립트가 종료 코드 2 로 끝나면 막히고, stderr 내용이 이유로 모델에게 간다 |
| `Stop` | 답을 끝내려 할 때 | `{"decision": "block", "reason": "..."}` 를 출력하면 안 끝나고, reason 을 보고 답을 고친다 |

```mermaid
flowchart LR
    U["사용자 요청"] --> M["모델"]
    M -->|"Agent 호출"| P{"PreToolUse 훅"}
    P -->|"model 없음 → exit 2"| M
    P -->|"통과"| T["서브에이전트"]
    M -->|"답 끝내려 함"| S{"Stop 훅"}
    S -->|"영어 줄 · 확인 언급 없음 → block"| M
    S -->|"통과"| E["답 출력"]
```

## **세 가지 규칙**
원래 회사에서 팀원들 쓰라고 만든 훅 묶음이 있었다. 그걸 개인 PC 용으로 옮기면서 이름만 바꿨다. 규칙은 세 개다.

**서브에이전트 모델 강제.** `PreToolUse` 에서 `Agent` 호출을 본다. 입력에 `model` 이 없으면 막는다. 예외가 둘 있다. `fork` 는 원래 모델 지정을 무시하고, 플러그인 에이전트(`플러그인:이름`)는 자기 정의에 모델이 있다.

~~~python
def pre_tool(data):
    if data.get("tool_name") != "Agent":
        return
    inp = data.get("tool_input") or {}
    kind = inp.get("subagent_type") or ""
    if kind != "fork" and ":" not in kind and not inp.get("model"):
        sys.stderr.write('model 을 정할 것. 검색·반복은 "sonnet", 정말 어려운 판단만 "opus"\n')
        sys.exit(2)
~~~

**영어 답변 되돌리기.** `Stop` 에서 마지막 답을 본다. 코드 블록, 인라인 코드, URL, 경로를 먼저 지운다. 그다음 한글이 하나도 없는 줄에 영어 단어가 5개 이상 이어지면 영어 문장으로 본다. 걸리면 그 줄을 보여주며 한국어로 다시 쓰게 한다. 기준을 "영어 단어가 있으면" 으로 잡으면 `Cloudflare Pages` 같은 고유명사에도 걸려서 못 쓴다.

**코드 고친 뒤 영향·확인 요구.** 이게 제일 쓸모 있었다. `Stop` 시점에 transcript(대화 기록 JSONL)를 거꾸로 읽어 이번 턴에 코드 파일을 고친 도구 호출이 있었는지 본다. `Edit`·`Write` 의 파일 확장자를 보고, 셸 명령은 `sed -i` 같은 쓰기 흔적을 본다. 고쳤는데 답에 "영향" 과 "확인" 이야기가 없으면 한 번 되돌린다.

"이번 턴" 을 자르는 게 생각보다 까다로웠다. transcript 에서 `type: user` 인 항목이 전부 사람 입력은 아니다. 도구 결과(`tool_result`)도 user 항목으로 들어온다. 그래서 글자(text) 블록이 있는 user 항목을 만날 때까지만 거슬러 올라간다.

## **무한 반복과 실패할 때**
`Stop` 훅이 막으면 모델이 답을 고쳐 다시 끝내려 하고, 그때 훅이 또 돈다. 고친 답도 기준에 걸리면 끝없이 돈다. 입력에 `stop_hook_active` 가 들어오는데, 이게 참이면 **이미 한 번 막은 뒤**라는 뜻이다. 그때는 아무것도 안 한다. 한 턴에 최대 한 번만 되돌린다.

반대로 훅 자체가 실패하면 어떻게 할지도 정해야 했다. 입력 형식이 바뀌거나 transcript 를 못 읽을 수 있다. 그때는 막지 않고 통과시킨다. 습관 교정 훅이 고장 나서 일이 멈추는 게 습관을 한 번 놓치는 것보다 나쁘다. 보안 점검이었으면 반대로 했을 거다.

## **Windows 에서 훅이 조용히 안 돌았다**
회사 버전은 훅 명령이 `python "${CLAUDE_PLUGIN_ROOT}/scripts/guard.py"` 였다. 개인 PC 에 설치하기 전에 확인해 보니 이랬다.

~~~text
$ python --version
Python
$ echo $?
49
~~~

`python` 이 진짜 파이썬이 아니었다. `C:\Users\…\AppData\Local\Microsoft\WindowsApps\python.exe`, 스토어로 안내하는 바로가기다. 파이썬은 따로 깔려 있었는데 PATH 에서 이게 먼저 잡혔다. 실행하면 아무 일도 안 하고 49 로 끝난다.

여기가 함정이다. Claude Code 훅은 **종료 코드 2 일 때만 막고**, 그 밖의 0 아닌 코드는 "막지 않는 오류" 로 처리한다. 그러니까 이 상태로 설치했으면 훅이 한 번도 안 돌면서 에러도 없이 지나갔을 거다. 규칙이 지켜지는 줄 알았을 거고.

이 PC 에서는 `py` 런처가 제대로 잡혀 있어서 명령을 `py -3 ...` 으로 바꿨다. 설치한 뒤에는 훅을 직접 불러서 막히는지 봤다.

~~~bash
$ echo '{"hook_event_name":"PreToolUse","tool_name":"Agent","tool_input":{"prompt":"x"}}' \
    | py -3 scripts/guard.py; echo "exit=$?"
model 을 정할 것. ...
exit=2
~~~

설치했다고 끝내지 말고, 막혀야 할 입력을 한 번 넣어 본다. 막지 않는 오류는 아무도 안 알려준다.

## **플러그인으로 묶기**
훅을 `~/.claude/settings.json` 에 직접 적어도 되는데, 플러그인으로 묶었다. 규칙 끄고 켜는 명령(스킬)도 같이 들고 다닐 수 있다. 공개할 생각은 없어서 로컬 폴더를 마켓으로 등록했다.

~~~text
claude-plugins/
├─ .claude-plugin/marketplace.json   ← 마켓 이름, 플러그인 목록
└─ keencho-guard/
   ├─ .claude-plugin/plugin.json
   ├─ hooks/hooks.json               ← PreToolUse(Agent), Stop
   ├─ scripts/guard.py
   └─ skills/keencho-guard/SKILL.md  ← /keencho-guard 로 규칙 켜고 끄기
~~~

~~~bash
claude plugin marketplace add "C:\workspace\keencho\claude-plugins"
claude plugin install keencho-guard@keencho-plugins --scope user
~~~

규칙을 끄는 건 환경변수로 한다. `settings.json` 의 `env` 에 `KEENCHO_GUARD_OFF=korean,verify` 처럼 넣으면 그 규칙만 빠진다. 레포 단위로 끄고 싶으면 그 레포의 `.claude/settings.json` 에 넣으면 된다.

## **커밋 메시지는 git 에서 막는다**
커밋 머리말은 Claude Code 훅이 아니라 git 훅으로 막았다. 모델이 커밋하든 내가 직접 하든 똑같이 걸려야 해서다.

`commit-msg` 훅이 첫 줄을 본다. `feat` `fix` `docs` `style` `refactor` `perf` `test` `build` `ci` `chore` `revert` 중 하나에 `(scope)` 와 `!` 는 있어도 되고, 그 뒤에 `: 요약` 이 와야 한다. `Merge`, `Revert`, `fixup!` 처럼 git 이 만드는 메시지는 통과시킨다.

~~~sh
if printf '%s' "$first" | grep -Eq '^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?: .+'; then
  ok=1
fi
~~~

모든 레포에 걸려면 `git config --global core.hooksPath <폴더>` 를 쓴다. 여기서 두 번 걸렸다.

**전역 훅 폴더를 지정하면 레포의 `.git/hooks` 를 안 본다.** 레포마다 걸어 둔 훅이 있으면 조용히 죽는다. 그래서 전역 폴더에 훅 이름마다 작은 스크립트를 두고, 같은 이름의 레포 훅이 있으면 이어서 실행하게 했다. 다만 `reference-transaction` 은 뺐다. 브랜치나 참조가 바뀔 때마다 돌아서, 셸을 한 번씩 띄우는 것만으로 git 이 느려진다. (husky 처럼 레포 설정에 `core.hooksPath` 를 따로 쓰는 경우는 레포 설정이 전역보다 우선이라 영향이 없다.)

**줄바꿈.** 훅 폴더를 git 으로 관리하는데, Windows 에서 `autocrlf` 가 켜져 있으면 다음 체크아웃 때 스크립트가 CRLF 로 바뀐다. 셸 스크립트에 `\r` 이 섞이면 첫 줄부터 깨진다. `.gitattributes` 에 `git-hooks/* text eol=lf` 를 넣어 고정했다.

~~~text
$ git commit --allow-empty -m "잘못된 메시지"
커밋 거절(commit-msg 훅): 첫 줄을 'type: 요약' 형식으로 써 주세요.
~~~

AI 서명은 훅으로 막지 않았다. 이건 메모리(다음 세션에도 읽히는 메모)에 "커밋에 서명 넣지 말 것" 으로 남겼다. 이미 올라간 커밋은 이력을 다시 써서 서명을 지우고 강제 푸시했다. 원격에 다른 커밋이 끼어 있지 않은지 확인하고, 바꾸기 전후 트리가 같은지(`git diff` 가 비는지) 보고 밀었다.

## **덤: 푸시하다 멈춘 이유**
얼마 전 모델이 푸시하다가 2분 넘게 멈춘 적이 있다. 프로세스를 보니 `git-credential-manager` 가 떠 있었다. GitHub 계정 선택 창이 화면 어딘가에 떠서 클릭을 기다리고 있었다. 이 PC 에 개인 계정과 회사 계정이 둘 다 로그인돼 있어서, 푸시할 때마다 어느 쪽으로 할지 묻는 거였다.

처음엔 경로별로 사용자 이름을 지정했다(`credential.https://github.com.useHttpPath` + `credential.<url>.username`). 회사 레포에서 창 없이 접속해 보니 실패했다. 경로를 키에 넣으니 이미 저장된 로그인 정보를 못 찾았다.

결국 원격 주소에 사용자 이름을 끼워 넣는 쪽으로 갔다. 레포마다 바꾸는 대신 `insteadOf` 로 전역에서 바꾼다.

~~~bash
git config --global url."https://keencho@github.com/keencho/".insteadOf "https://github.com/keencho/"
git config --global url."https://<회사계정>@github.com/<회사조직>/".insteadOf "https://github.com/<회사조직>/"
~~~

주소에 사용자 이름이 있으면 자격 증명 관리자가 그 계정을 바로 고른다. 새로 클론하는 레포에도 자동으로 붙는다. 확인은 `GCM_INTERACTIVE=never` 를 켜고 접속해 봤다. 창을 못 띄우게 해 두면, 실패할 때 멈추는 대신 에러가 난다.

## **4주 돌려 보니**
같은 규칙을 회사 PC 에서는 11월 17일부터 돌리고 있었다. 남아 있는 대화 기록에서 훅이 막은 횟수를 세어 봤다.

| 규칙 | 걸린 횟수 |
|---|---|
| 코드 고친 뒤 영향·확인 | 17 |
| 영어 답변 | 12 |
| 서브에이전트 모델 | 4 |

모델 규칙은 11월에 4번 걸리고 12월에는 한 번도 안 걸렸다. 확인 규칙은 반대로 17번이 전부 12월이다.

영어 규칙에 걸린 줄은 두 종류였다. 하나는 진짜로 미끄러진 경우다. 백그라운드 작업을 기다리면서 "아직 돌고 있다" 고 알리는 한 줄이 꼭 영어로 나왔다. 긴 작업 중간의 짧은 보고에서 규칙이 잘 빠지는 것 같다.

다른 하나는 출처 목록이었다. 검색 결과를 링크로 붙이면 영어 페이지 제목이 그대로 들어간다. 주소는 지우고 보는데 `[제목` 부분이 남아서 영어 문장으로 잡혔다. 고쳐야 할 답이 아니라 기준이 거친 쪽이다. 이건 아직 손대지 않았다.
