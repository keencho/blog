---
title: AWS 공식 에뮬레이터로 계정 없이 돌려보기
author: keencho
date: 2026-11-16 14:20:00 +0900
categories: [AWS]
tags: [AWS, DevOps]
---

AWS 가 [공식 로컬 에뮬레이터](https://github.com/aws/aws-emulator)를 냈다. 계정 없이 내 노트북이나 CI 에서 AWS API 를 그대로 부를 수 있다.

LocalStack 이나 moto 를 써본 사람은 이게 무슨 뜻인지 바로 안다. 테스트에서 S3 에 파일 하나 올리려고 실제 계정을 찌르거나, 가짜 구현을 믿고 짰다가 운영에서 갈라지는 일을 겪어봤을 테니까. 이번 건 **AWS 가 직접 만들고 일치도 점수까지 공개한다.**

받아서 띄워보고 이것저것 찔러봤다. 결론부터 적으면 **흔히 쓰는 경로는 대체로 돌아간다.**

> [!NOTE]
> 이 글은 **v1.0.385 · 2026-11-14 릴리스** 기준이다. 여드레 동안 서른 개가 나왔으니 지금은 또 달라져 있을 수 있다.

## **깔고 띄우는 데 20초**

먼저 알아둘 것. **에뮬레이터는 Linux 에서만 네이티브로 돈다.** Windows 와 macOS 는 Docker 로 간다. 문서가 주는 설치 경로는 넷이다 — Linux 패키지, Docker, AI 코딩 에이전트용 스킬, 그리고 Rust 테스트 프로세스 안에 넣는 embedded 모드.

WSL2 에 패키지로 깔았다. 데비안 계열은 두 줄이다.

```bash
curl -fsSLo aws-emulator.deb https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator_amd64.deb
sudo apt-get install -y ./aws-emulator.deb
```

RPM 계열은 한 줄로 끝난다.

```bash
sudo dnf install -y https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator-x86_64.rpm
```

179MB 받는 데 18초, 설치가 3.7초 걸렸다.

```bash
$ aws-emulator -v
Version: 1.0.385
Release date: 2026.11.14
```

띄우면 1초 만에 뜬다.

```bash
$ aws-emulator -p 9297 -t off &
$ curl -sk https://127.0.0.1:9297/__admin/health
ok
```

`-t off` 는 사용 기록 보내기를 끄는 것인데 **기본이 켜져 있다.** 매번 붙이기 번거로우면 `~/.aws/emulator/config.toml` 에 적어두면 된다.

```toml
[telemetry]
enabled = false
```

제대로 꺼졌는지는 뜰 때 로그가 알려준다. 어느 경로로 꺼졌는지까지 찍어준다.

```
This emulator collects usage and error telemetry: disabled (via /root/.aws/emulator/config.toml)
```

뜰 때 포트별로 자격증명과 인증서를 만들어둔다. Java 용 트러스트스토어까지 같이 나온다.

```
~/.aws/emulator/9297/
├── emulator_credentials
├── ca.pem
├── truststore.p12      ← Java 용
└── config
```

WSL2 는 `localhost` 를 포워딩해주니 **Windows 쪽 AWS CLI 로 그대로 붙는다.** 환경 변수만 에뮬레이터로 돌리면 되고 실제 프로파일은 건드리지 않는다.

```bash
export AWS_ENDPOINT_URL="https://127.0.0.1:9297"
export AWS_SHARED_CREDENTIALS_FILE="$HOME/.aws/emulator/9297/emulator_credentials"
export AWS_CA_BUNDLE="$HOME/.aws/emulator/9297/ca.pem"
export AWS_REGION=us-east-1
```

제대로 붙었는지는 이걸로 확인한다.

```bash
$ aws sts get-caller-identity
{
    "UserId": "AIDAH5I7GEMO7ADXNFAZU",
    "Account": "000000000000",
    "Arn": "arn:aws:iam::000000000000:user/emulator"
}
```

> [!WARNING]
> `Account` 가 `000000000000` 이어야 에뮬레이터로 간 것이다. **실제 계정 번호가 나오면 요청이 진짜 AWS 로 새고 있다는 뜻**이다. 테스트에 붙이기 전에 이것부터 확인하는 게 좋다.

Docker 로 간다면 알아둘 게 둘 있다. **공식 이미지는 없다.** 문서가 여덟 줄짜리 Dockerfile 을 주고 직접 빌드하라고 한다. 캐시 없이 41초, 컨테이너 기동은 1.1초였다.

```bash
docker build -t aws-emulator .
docker run --rm --memory=2g -p 127.0.0.1:9297:9297   -e HOME="$HOME" -v "$HOME/.aws/emulator:$HOME/.aws/emulator"   aws-emulator -p 9297
```

`-v` 를 빼면 자격증명과 인증서가 컨테이너 안에만 생겨서 호스트의 CLI 가 못 읽는다.

> [!CAUTION]
> 포트는 반드시 `-p 127.0.0.1:9297:9297` 로 묶는다. 짧게 `-p 9297:9297` 로 쓰면 **네트워크 전체에 열린다.** 서명을 요구하지 않고 받는 서비스도 있어서, 문서도 그런 경우엔 에뮬레이터를 바깥에서 못 닿게 두라고 적어두었다.

## **생각보다 많이 된다**

### **저장소와 메시지**

S3 는 버킷 만들고 올리고 받는 게 그냥 된다.

```bash
$ aws s3api create-bucket --bucket my-test-bucket
{ "Location": "/my-test-bucket", "BucketArn": "arn:aws:s3:::my-test-bucket" }

$ aws s3 cp t.txt s3://my-test-bucket/t.txt
$ aws s3 cp s3://my-test-bucket/t.txt -
hello emulator
```

DynamoDB·SQS·SNS 도 마찬가지다. 테스트에서 제일 많이 건드리는 것들이라 여기가 되면 절반은 해결이다.

### **CloudFormation 스택이 올라간다**

이쪽은 기대하지 않았다. 뒤에 적을 일치도 점수가 **22.7%** 로, 내가 추린 22개 중 가장 낮았기 때문이다. 그런데 S3 와 SQS 를 만드는 스택을 올려보니

```
상태: CREATE_COMPLETE
```

버킷도 큐도 실제로 생겼다. 그래서 조금 더 복잡하게 — IAM Role, DynamoDB 테이블, Lambda 함수에 `!Ref` 와 `!GetAtt` 참조까지 넣어서 올려봤다.

```
상태: CREATE_COMPLETE
```

이것도 통과했다. 만들어진 Lambda 를 불러보니 진짜로 실행된다.

```bash
$ aws lambda invoke --function-name cfn-fn out.json
{ "StatusCode": 200, "ExecutedVersion": "$LATEST" }

$ cat out.json
{"ok":true}
```

삭제도 된다. **점수만 보고 포기했으면 몰랐을 부분이다.**

### **에러까지 따라 한다**

맞는 요청이 되는 것보다 **틀린 요청이 똑같이 틀리는 게** 테스트에서는 더 중요하다. DynamoDB 테이블 이름을 두 글자로 만들어봤다.

```
ValidationException: 1 validation error detected: Value 'ab' at 'tableName'
failed to satisfy constraint: Member must have length greater than or equal to 3
```

AWS 가 주는 문구 그대로다. KMS 쪽은 더 깐깐했다. 키 정책을 전부 거부로 바꾸려 했더니 이렇게 막았다.

```
MalformedPolicyDocumentException: The new key policy will not allow you to
update the key policy in the future.
```

AWS 의 락아웃 방지 가드레일까지 재현한 것이다.

### **권한도 평가한다**

문서는 **일부 서비스가 IAM 정책을 평가하되 AWS 와 같은 방식은 아니다**라고 적어두었다. 어디까지 되는지 궁금해서 사용자를 하나 만들어봤다.

```bash
$ aws iam create-user --user-name limited
$ aws iam create-access-key --user-name limited
```

그 키로 부르면 `user/limited` 로 인식한다. 권한을 시험해보면

```
정책 없음          AccessDenied: ... because no identity-based policy allows the s3:GetObject action
GetObject 만 허용  읽기 성공
PutObject 시도     AccessDenied: ... because no identity-based policy allows the s3:PutObject action
```

허용한 것만 되고 안 준 것은 막힌다. 여기까지는 문서가 말한 범위 안이다.

그런데 **문서가 "확인하지 않는다"고 못 박은 것까지 확인했다.** 버킷 정책으로 이 사용자만 막아봤더니

```
정책 없음   읽기 성공
Deny 추가   AccessDenied: ... with an explicit deny in a resource-based policy
```

KMS 키 정책도 똑같이 막혔다. 이 둘은 문서가 분명히 안 본다고 적어둔 것이라 부록에 따로 정리했다.

## **안 되는 것**

**상태가 전부 메모리에 있다.** 프로세스를 죽였다 띄우면 다 사라진다. 직접 확인해봤다.

```
버킷 my-test-bucket     없음
버킷 cfn-made-bucket    없음
스택 demo               없음
Lambda cfn-fn             없음
```

뒤집으면 이게 유일한 초기화 수단이라는 뜻이기도 하다. `moto` 처럼 테스트마다 가볍게 리셋할 수가 없다. 대신 재시작은 싸다. 강제로 끊고 곧바로 다시 띄워도 1초면 뜬다.

**재시작하면 자격증명과 인증서도 새로 생긴다.** 문서에도 적혀 있다 — 깨끗이 멈출 때 그 포트의 파일을 지우고, 다음에 뜰 때 새로 만든다. 알고도 당했다. 한 번 복사해둔 `ca.pem` 을 계속 쓰면 다음 재시작부터 이렇게 끊긴다.

```
SSL validation failed ... certificate verify failed: self-signed certificate
```

테스트 스크립트라면 띄울 때마다 `~/.aws/emulator/<포트>/` 를 다시 읽게 짜야 한다.

**교차 계정은 안 된다.** 계정이 `000000000000` 하나뿐이라 여러 계정을 오가는 흐름은 시험할 방법도 없다.

그 밖에 문서가 적어둔 제약은 이렇다. 리전과 계정을 받아주긴 하지만 그걸로 리소스를 나누지는 않고, 동작 검증은 `us-west-2` 한 곳에서만 했다(글로벌 서비스는 `us-east-1`). 장시간 사용과 부하는 검증하지 않았다고 한다.

## **어디에 쓰나**

**CI 에서 실제 계정을 찌르던 테스트.** 여기가 1순위다. S3 업로드나 SQS 발행을 확인하는 정도라면 그대로 옮겨볼 만하다. 계정 비용과 테스트 격리 문제가 같이 사라진다.

**로컬 개발.** 계정 없이 앱을 띄워보는 용도. 신입이 들어와도 AWS 계정부터 받을 필요가 없다.

**간단한 IaC 검증.** 점수는 낮지만 흔한 스택은 올라간다. 다만 복잡한 스택까지 믿을 수 있는지는 각자 템플릿으로 확인해봐야 한다.

**보안 테스트는 아직 아니다.** 문서가 안 본다고 적은 둘이 실제로는 동작했지만, 그렇다고 전부 믿을 수 있다는 뜻은 아니다. 어긋나 있으니 문서만 보고 판단할 수가 없다는 쪽에 가깝다. 문서도 AWS 가 거부할 요청이 통과하거나 허용할 요청이 막힐 수 있다고 양쪽 다 경고한다. 쓸 거면 내 정책으로 한 번 확인하고 쓰는 게 맞다.

---

## **부록 — 점수를 직접 세어보기**

여기부터는 숫자다. 궁금하지 않으면 안 읽어도 된다.

AWS 는 일치도(fidelity) 점수를 릴리스마다 공개한다. 그런데 [문서](https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html)는 "발표한다"고만 적혀 있고, 릴리스 노트를 열어보면 이런 줄만 수십 개 늘어서 있다.

```
- fix: sns-8-net-new-validation-causes-string-array
- fix: ssm-getopssummary-stub
```

한참 헤매다 찾았다. 점수는 노트가 아니라 **첨부 파일**에 들어 있다.

```bash
gh api repos/aws/aws-emulator/releases/latest \
  --jq '.assets[] | select(.name=="scores.json.gz") | .browser_download_url' \
  | xargs curl -sL | gunzip > scores.json
```

1.1MB 를 풀면 16MB 다. 테스트 하나하나의 결과가 다 들어 있다.

### **65.5%, 그런데 두 묶음이 섞여 있다**

```
behavioral   23,691 / 32,839 = 72.1%
wire          4,814 / 10,709 = 45.0%
─────────────────────────────────────
합계         28,505 / 43,548 = 65.5%
```

`behavioral` 은 [평가 스위트 저장소](https://github.com/aws/aws-emulator-evaluation-suite)에 코드가 공개돼 있다. README 에 **모든 테스트는 샌드박스 AWS 계정 두 곳 이상에서 검증한 뒤에 넣었다**고 적혀 있다. 이 테스트가 주장하는 "AWS 의 동작"은 추측이 아니라는 뜻이다.

`wire` 는 문서 어디에도 설명이 없다. 그래서 데이터를 뜯어봤더니 **여러 단계짜리 워크플로**였다.

```json
"steps": [
  { "key": "setup#1",    "operation": "CreateBrowserProfile", "outcome": "pass" },
  { "key": "task#5",     "operation": "DeleteBrowserProfile", "outcome": "mismatch" },
  { "key": "teardown#6", "operation": "DeleteBrowserProfile", "outcome": "mismatch" }
]
```

단계 수 중앙값이 5고 가장 긴 건 731단계짜리다. 실패는 **96% 가 `task` 단계**에서 난다. 리소스를 만드는 건 되는데 본 작업에서 갈린다는 뜻이다.

### **서비스별**

합산 기준이고, 내가 쓰거나 쓸 법한 것으로 22개를 골랐다. 전체는 355개 서비스가 집계돼 있다.

| 서비스 | 통과 / 전체 | 비율 |
|---|---|---|
| SNS | 557 / 641 | 86.9% |
| KMS | 423 / 510 | 82.9% |
| Step Functions | 772 / 987 | 78.2% |
| EventBridge | 757 / 968 | 78.2% |
| Secrets Manager | 345 / 444 | 77.7% |
| SQS | 1,190 / 1,536 | 77.5% |
| API Gateway | 898 / 1,219 | 73.7% |
| S3 | 2,061 / 2,845 | 72.4% |
| DynamoDB | 1,542 / 2,142 | 72.0% |
| CloudWatch | 974 / 1,378 | 70.7% |
| CloudFront | 581 / 822 | 70.7% |
| CloudWatch Logs | 857 / 1,235 | 69.4% |
| IAM | 830 / 1,238 | 67.0% |
| ECR | 326 / 487 | 66.9% |
| Lambda | 1,912 / 3,021 | 63.3% |
| STS | 163 / 261 | 62.5% |
| ALB/NLB | 424 / 724 | 58.6% |
| ECS | 551 / 965 | 57.1% |
| EC2 | 1,246 / 2,499 | 49.9% |
| RDS | 374 / 775 | 48.3% |
| SSM | 263 / 760 | 34.6% |
| CloudFormation | 973 / 4,282 | 22.7% |

### **점수가 낮다고 못 쓰는 게 아니다**

이 표를 처음 봤을 때 CloudFormation 은 포기였다. 그런데 앞에서 본 대로 스택은 올라간다.

**테스트가 엣지 케이스를 보기 때문이다.** CloudFormation 테스트 4,282개는 온갖 리소스 타입과 실패 경로를 훑는다. 흔히 쓰는 경로는 그중 일부일 뿐이다. 반대로 점수가 높아도 내 경로가 깨질 수 있다.

**결국 표를 믿지 말고 내 코드로 한 번 돌려보는 수밖에 없다.** 그래도 어느 서비스가 더 위험한지 짐작하는 데는 쓸모가 있다.

### **숫자를 세다 걸린 것**

- `services` 가 `com.amazonaws.s3#AmazonS3` 같은 Smithy 네임스페이스라 앞뒤를 떼야 읽을 수 있다
- 한 테스트가 여러 서비스를 가리키는 경우가 있어서 **서비스별 합이 전체보다 크다.** 교차 서비스 테스트(`apigateway__dynamodb__lambda` 같은 것)는 각 서비스에 모두 센다
- 결과가 셋이다. `pass` · `fail` 말고 `skipped` 가 84건 있어서 실패는 `43,548 − 28,505 = 15,043` 이 아니라 **14,959건**이다

전체 실패 중 **오류 응답을 기대한 자리에 200 이 온 것이 203건** 있었다. AWS 는 거부하는데 에뮬레이터는 통과시킨다는 뜻이다. 비율로는 1.4% 지만 테스트를 통과시키는 방향의 오차라 조용히 지나간다. 반대로 아직 안 만든 API 때문에 깨지는 테스트가 955건인데, 이쪽은 `501 NotImplemented` 로 떨어져 바로 실패하니 차라리 낫다.

---

## **부록 — 문서와 다른 점**

문서의 [보안 페이지](https://docs.aws.amazon.com/emulator/latest/userguide/security.html)를 읽고 "IAM 쪽은 아예 못 쓰겠구나" 했는데, 돌려보니 둘이 달랐다.

| 문서가 말한 것 | 실제 |
|---|---|
| S3 버킷 정책을 확인하지 않는다 | **확인한다.** `explicit deny in a resource-based policy` 로 거부 |
| KMS 키 정책을 확인하지 않는다 | **확인한다.** 같은 방식으로 거부 |
| 교차 계정·교차 리전을 지원하지 않는다 | 맞다 (시험 불가) |
| 에뮬레이터 자기 키로 서명한 요청은 거부하지 않는다 | 맞다. 다른 키로 서명하면 `InvalidClientTokenId` 로 막는다 |

IAM 정책 쪽은 다른 점이 아니었다. 문서가 "일부 서비스는 평가한다"고 이미 적어두었는데, 내가 "평가하지 않는다"로 읽었던 것이다. 마지막 줄도 마찬가지다. 여기서 말하는 "자기 키"는 내가 만든 가짜 키가 아니라 **에뮬레이터가 뜰 때 만든 키**다. 그 키로 서명하면 정책으로 막지 않고, 다른 키는 막는다 — 문서 그대로다.

여드레에 서른 개씩 릴리스가 나오는 중이라 **문서가 적어둔 제약은 릴리스마다 바뀔 수 있다.** "문서에 안 된다고 적혀 있으니 안 되겠지" 하고 넘기지 말고 한 번 찔러보는 게 낫다.

문서가 맞은 것도 있다. 상태가 메모리에만 있다는 것, 교차 계정이 안 된다는 것은 그대로였다.

버전은 최신을 쓰라고 문서가 권한다. 다만 새 릴리스가 테스트 결과를 바꾸면 그때는 고정하라고 덧붙인다. **이미 통과한 테스트는 회귀하지 않는다**고도 적어두었다. 그래도 보안 수정은 최신 릴리스에만 들어가니, 고정하면 그쪽이 손해다.

다음은 회사 CI 에서 실제 계정을 쓰던 테스트를 옮겨볼 차례다. 거기서 깨지는 것들이 이 표와 얼마나 맞는지가 진짜 답일 것이다.
