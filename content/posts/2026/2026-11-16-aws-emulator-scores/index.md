---
title: AWS 에뮬레이터를 믿어도 되는 범위
author: keencho
date: 2026-11-16 14:20:00 +0900
categories: [AWS]
tags: [AWS, DevOps]
---

> [!NOTE]
> 이 글의 숫자는 **v1.0.385 · 2026-11-14 측정분**이다. 릴리스가 자주 나와서 지금은 달라져 있을 수 있다. 받아서 세는 방법은 아래에 적어 뒀으니 직접 재 보면 된다.

AWS 가 [공식 로컬 에뮬레이터](https://github.com/aws/aws-emulator)를 냈다. 계정 없이 로컬이나 CI 에서 AWS API 를 부를 수 있다. 소개는 이미 여러 곳에 올라왔으니 여기서는 다른 걸 보려고 한다.

궁금한 건 하나였다. **어디까지 맞나.**

LocalStack 이든 moto 든 이런 도구는 비슷한 방식으로 발등을 찍는다. 되는 줄 알고 테스트를 짜두면, 실제 AWS 에 올리고 나서야 갈라지는 지점이 나온다. 그래서 "에뮬레이터가 나왔다" 보다 "몇 퍼센트나 맞느냐" 가 먼저 궁금했다.

마침 AWS 가 그 숫자를 공개하고 있다. 그걸 받아서 세어보고, 그다음 직접 띄워서 찔러봤다. **둘이 꽤 어긋났다.**

## **점수는 릴리스 첨부에 있다**

[공식 문서](https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html)는 "일치도(fidelity) 점수를 릴리스마다 발표한다" 고만 적혀 있다. 그런데 릴리스 노트를 열어보면 이런 줄만 수십 개 늘어서 있다.

```
- fix: sns-8-net-new-validation-causes-string-array
- fix: ssm-getopssummary-stub
- fix: cloudfront-6-net-new-resource-policy-causes-a
```

한참 헤매다 찾았다. 점수는 노트가 아니라 **첨부 파일**에 들어 있다. `scores.json.gz`, 1.1MB 짜리다.

```bash
gh api repos/aws/aws-emulator/releases/latest \
  --jq '.assets[] | select(.name=="scores.json.gz") | .browser_download_url' \
  | xargs curl -sL | gunzip > scores.json
```

풀면 16MB 다. 테스트 하나하나의 결과가 다 들어 있다.

```json
{
  "commit": "813af480...",
  "scoredAt": "2026-11-14T18:34:58Z",
  "units": [
    {
      "kind": "wire",
      "outcome": "fail",
      "services": ["com.amazonaws.acmpca#ACMPrivateCA"],
      "detail": {
        "operation": "PutPolicy",
        "expected": { "status": 400, "errorCode": "InvalidPolicyException" },
        "actual":   { "status": 200 }
      }
    }
  ]
}
```

집계하면서 걸린 것이 세 가지 있었다.

**`services` 가 Smithy 네임스페이스다.** `com.amazonaws.s3#AmazonS3` 같은 형태라 앞뒤를 떼야 사람이 읽을 이름이 된다.

**서비스별 합이 전체보다 크다.** 한 테스트가 여러 서비스를 가리키는 경우가 있어서 그렇다. `apigateway__dynamodb__lambda` 처럼 교차 서비스 테스트가 섞여 있고, 그런 건 각 서비스에 모두 센다. 서비스별 통과율은 봐도 되지만 그걸 더해서 전체를 구하면 안 된다.

**결과가 셋이다.** `pass` · `fail` 말고 `skipped` 가 84건 있다. 그래서 실패는 `43,548 − 28,505 = 15,043` 이 아니라 **14,959건**이다.

## **세어보니 65.5%, 그런데 두 묶음이 섞여 있다**

```
28,505 / 43,548 = 65.5%
```

그냥 세면 이렇게 나온다. 처음엔 이 숫자를 들고 "삼분의 일이 안 맞는구나" 했는데, `kind` 필드를 보고 생각이 바뀌었다.

```
behavioral   23,691 / 32,839 = 72.1%
wire          4,814 / 10,709 = 45.0%
─────────────────────────────────────
합계         28,505 / 43,548 = 65.5%
```

`behavioral` 은 [평가 스위트 저장소](https://github.com/aws/aws-emulator-evaluation-suite)에 코드가 공개돼 있는 테스트다. README 에 **모든 fidelity 테스트는 샌드박스 AWS 계정 두 곳 이상에서 검증한 뒤에 넣었다**고 적혀 있다. 이 테스트가 주장하는 "AWS 의 동작" 은 추측이 아니라는 뜻이다.

`wire` 는 문서 어디에도 설명이 없다. 평가 스위트 저장소에도 없고 `manifest.jsonl` 에도 없다. 그래서 데이터를 뜯어봤더니 **직렬화 수준이 아니라 여러 단계짜리 워크플로**였다.

```json
"steps": [
  { "key": "setup#1",    "operation": "CreateBrowserProfile",  "outcome": "pass" },
  { "key": "task#2",     "operation": "ListBrowserProfiles",   "outcome": "pass" },
  { "key": "task#5",     "operation": "DeleteBrowserProfile",  "outcome": "mismatch" },
  { "key": "teardown#6", "operation": "DeleteBrowserProfile",  "outcome": "mismatch" }
]
```

`setup` 으로 리소스를 만들고, `task` 로 작업을 돌리고, `teardown` 으로 치운다. 단계 수 중앙값이 5 이고 가장 긴 건 731단계짜리다. 실패는 **96% 가 `task` 단계**에서 난다 — 셋업은 되는데 본 작업에서 갈린다는 뜻이다.

```
깨지는 단계   task 5,637 (96%) · setup 206 (3%) · teardown 45 (1%)
어긋나는 것   status 3,379 · body 2,417 · headers 81
```

그러니 `wire` 45% 를 "사소한 직렬화 차이" 로 넘길 수 없다. **실제 워크플로를 돌리다 갈라진 것들이다.** 다만 테스트 코드가 공개돼 있지 않아 무엇을 기대했는지는 `expected` 필드로만 짐작할 수 있다.

**65.5% 는 성격이 다른 두 묶음을 섞은 숫자다.** 코드가 공개된 쪽만 보면 72.1% 고, 공개되지 않은 워크플로 쪽은 45% 다.

## **서비스별로는 이렇게 갈린다**

합산(`behavioral` + `wire`) 기준이고, 내가 쓰거나 쓸 법한 것들로 22개를 골랐다. 전체는 355개 서비스가 집계돼 있고 표에 없는 것 중에도 높은 게 있다 — AppConfig 94.5%, ACM 88.8% 같은 것들이다.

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
| **CloudFormation** | **973 / 4,282** | **22.7%** |

여기까지 보고 결론을 냈다. 메시지·저장소 계열은 쓸 만하고, 컴퓨트는 애매하고, **CloudFormation 은 22.7% 니 IaC 검증은 포기**라고. 그리고 [문서의 한계 항목](https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html)을 읽고 "IAM 은 아예 쓰면 안 되는구나" 했다.

그런데 띄워보니 달랐다.

## **띄우는 것부터 막혔다**

Windows 라 Docker 로 가야 했다. 문서가 주는 Dockerfile 은 Amazon Linux 2023 에 RPM 을 얹는 식이다. 그런데 빌드가 안 됐다.

```
failed to do request: Head "https://public.ecr.aws/v2/...": dial tcp 75.2.101.78:443: i/o timeout
```

호스트에서 `curl` 로는 0.4초 만에 응답이 온다. 컨테이너 안에서만 막힌다. 들어가서 확인해보니 HTTP·HTTPS·ping 전부 안 나간다. DNS 만 된다. WSL 안에서도 같았다. 회사 PC 의 보안 소프트웨어가 가상 네트워크 트래픽을 잡고 있는 모양이다.

그래서 **호스트에서 받아서 넣는 방식**으로 돌아갔다. 데비안 패키지(178MB)를 받아 WSL 로 옮기고, `dpkg -x` 로 풀기만 했다. 설치도 `sudo` 도 필요 없다.

```bash
# 호스트에서
curl -LO https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator_amd64.deb

# WSL 에서
dpkg -x aws-emulator_amd64.deb root
root/opt/aws-emulator/bin/aws-emulator -p 9297 -t off
```

풀면 1GB 다. `-t off` 는 텔레메트리 끄기. 기본이 켜져 있다.

WSL2 는 `localhost` 를 포워딩해주기 때문에 **Windows 쪽 AWS CLI 로 그대로 붙는다.** 환경 변수만 에뮬레이터 쪽으로 돌리면 된다. 실제 프로파일은 건드리지 않는다.

```bash
export AWS_ENDPOINT_URL="https://127.0.0.1:9297"
export AWS_SHARED_CREDENTIALS_FILE="$HOME/.aws/emulator/9297/emulator_credentials"
export AWS_CA_BUNDLE="$HOME/.aws/emulator/9297/ca.pem"
export AWS_REGION=us-east-1
```

키와 인증서는 에뮬레이터가 뜰 때 알아서 만든다.

```bash
$ aws sts get-caller-identity
{
    "UserId": "AIDAH5I7GEMO7ADXNFAZU",
    "Account": "000000000000",
    "Arn": "arn:aws:iam::000000000000:user/emulator"
}
```

`Account` 가 `000000000000` 이면 에뮬레이터로 간 것이다. 실제 계정 번호가 나오면 요청이 AWS 로 새고 있다는 뜻이다.

## **문서가 세 군데 틀렸다**

### **① 버킷 정책을 확인한다**

문서는 **S3 버킷 정책을 확인하지 않는다**고 적어두었다. 그래서 거부 정책을 붙여놓고 읽어봤다.

```bash
$ aws s3api put-bucket-policy --bucket my-test-bucket --policy '{...Deny s3:GetObject...}'
$ aws s3api get-object --bucket my-test-bucket --key t.txt /tmp/t.txt

An error occurred (AccessDenied) when calling the GetObject operation:
User: arn:aws:iam::000000000000:user/emulator is not authorized to perform:
s3:GetObject on resource: "arn:aws:s3:::my-test-bucket/t.txt"
with an explicit deny in a resource-based policy
```

**막힌다.** 메시지 문구까지 AWS 와 같다. 정책을 지우면 다시 읽히고, 붙이면 또 막힌다. 세 번 왕복해봤다.

### **② 아무 키로나 서명하면 거부한다**

문서는 **자기 키로 서명한 요청을 거부하지 않는다**고 적어두었다. 가짜 키 두 개로 찔러봤다.

```
EMULATOR 형식 가짜 키   →  InvalidClientTokenId: The security token included in the request is invalid
AWS 문서의 예제 키      →  AccessDenied: Sign the request with the emulator credentials
```

둘 다 거부한다. 에뮬레이터가 발급한 키로 서명해야 통과한다.

### **②-2 IAM 사용자 정책도 평가한다**

문서는 **IAM 정책과 리소스 정책을 AWS 처럼 평가하지 않는다**고 못 박고 보안 테스트에 쓰지 말라고 했다. 그래서 사용자를 만들고 키를 따로 발급받아봤다.

```bash
$ aws iam create-user --user-name limited
$ aws iam create-access-key --user-name limited
```

**키가 발급되고, 그 키로 부르면 `user/limited` 로 인식한다.** 그 상태로 권한을 시험했다.

```
정책 없음          AccessDenied: ... because no identity-based policy allows the s3:GetObject action
GetObject 만 허용  읽기 성공
PutObject 시도     AccessDenied: ... because no identity-based policy allows the s3:PutObject action
```

허용한 것만 되고 안 준 것은 막힌다. 문구도 AWS 와 같다.

KMS 키 정책도 마찬가지였다. 관리는 허용하되 `kms:Encrypt` 만 거부하는 키 정책을 붙이니

```
AccessDeniedException when calling the Encrypt operation: User: arn:aws:iam::000000000000:user/emulator
```

**문서가 보안 한계로 적어둔 네 가지 중 세 가지가 실제와 달랐다.** 버킷 정책, 서명 검증, IAM·KMS 정책 평가가 모두 동작한다. 확인하지 못한 건 교차 계정 하나인데, 계정이 `000000000000` 하나뿐이라 시험할 방법이 없었다.

### **③ CloudFormation 22.7% 인데 스택은 올라간다**

점수만 보고 포기했던 쪽이다. S3 와 SQS 를 만드는 스택을 올려봤다.

```
상태: CREATE_COMPLETE
```

버킷도 큐도 실제로 생겼다. 그래서 조금 더 복잡하게 — IAM Role, DynamoDB 테이블, Lambda 함수에 `!Ref` 와 `!GetAtt` 참조까지 넣어서 올려봤다.

```
상태: CREATE_COMPLETE
```

이것도 통과했다. 만들어진 Lambda 를 불러보니 실제로 실행된다.

```bash
$ aws lambda invoke --function-name cfn-fn out.json
{ "StatusCode": 200, "ExecutedVersion": "$LATEST" }
$ cat out.json
{"ok":true}
```

삭제도 된다. **22.7% 라는 숫자에서 떠올린 그림과 많이 다르다.**

### **그러면 점수는 왜 낮은가**

테스트가 엣지 케이스를 보기 때문이다. CloudFormation 테스트 4,282개는 온갖 리소스 타입과 실패 경로를 훑는다. 흔히 쓰는 경로는 그중 일부다.

에러를 내는 쪽도 꽤 정확하다. DynamoDB 테이블 이름을 두 글자로 만들어봤다.

```
ValidationException: 1 validation error detected: Value 'ab' at 'tableName'
failed to satisfy constraint: Member must have length greater than or equal to 3
```

AWS 가 주는 문구 그대로다. KMS 는 한술 더 떴다. 키 정책을 전부 거부로 바꾸려 했더니 이렇게 막았다.

```
MalformedPolicyDocumentException: The new key policy will not allow you to
update the key policy in the future.
```

AWS 의 락아웃 방지 가드레일까지 재현한 것이다.

## **문서가 맞은 것 — 상태는 정말 날아간다**

재시작하면 다 사라진다는 건 사실이었다. 프로세스를 죽였다 다시 띄우고 확인해봤다.

```
버킷 my-test-bucket     없음
버킷 cfn-made-bucket    없음
스택 demo               없음
람다 cfn-fn             없음
큐   cfn-made-queue     없음
```

하나도 안 남는다. 테스트마다 초기화하고 싶다면 이게 유일한 방법이면서 동시에 **프로세스를 매번 다시 띄워야 한다는 뜻**이기도 하다. `moto` 처럼 가볍게 리셋할 수 없다.

포트를 바로 다시 잡지 못하는 것도 걸렸다. 죽이자마자 띄우면 `Address already in use` 로 실패한다. 테스트 스크립트에서 돌릴 거라면 포트가 풀릴 때까지 기다리는 처리가 필요하다.

## **그래서 어디에 쓰나**

**쓸 만한 자리.** CI 에서 실제 계정을 찌르던 테스트. S3 업로드, SQS 발행, DynamoDB 읽기 쓰기 정도는 그대로 돈다. 계정 비용과 테스트 격리 문제가 같이 사라진다. 간단한 CloudFormation 스택도 생각보다 잘 올라가니, IaC 를 아예 포기할 필요는 없다.

**확인하고 써야 할 자리.** 점수가 낮은 서비스라도 내가 쓰는 경로는 될 수 있고, 반대로 점수가 높아도 내 경로가 깨질 수 있다. **표를 믿지 말고 내 코드로 한 번 돌려보는 수밖에 없다.**

**아직 아닌 자리.** 여러 계정을 오가는 흐름(교차 계정 미지원)과 부하 테스트(검증 안 됨). 보안 쪽은 애매해졌다. 네 가지 중 셋이 실제로는 동작했으니 **문서만 보고 포기할 일은 아니지만**, 문서가 틀렸다는 사실 자체가 더 불안하다. 쓸 거면 내 정책으로 한 번 확인하고 쓰는 게 맞다.

## **정리**

- 점수는 릴리스 첨부 `scores.json.gz` 에 있다. 문서나 노트에는 없다
- 합산 65.5% 지만 `behavioral` 과 `wire` 가 섞인 값이다. 공개 검증된 쪽은 72.1%
- **문서의 한계 목록이 실제와 다르다.** 보안 한계 네 가지 중 셋이 틀렸다 — 버킷 정책·서명 검증·IAM·KMS 정책 평가가 모두 동작한다. CloudFormation 스택도 올라간다
- `wire` 45% 는 직렬화가 아니라 **워크플로 테스트**다. 96% 가 `task` 단계에서 깨진다
- 반대로 **점수는 실제보다 비관적으로 읽힌다.** 엣지 케이스를 세는 숫자라 흔한 경로의 성공률과는 다르다
- 에러 메시지와 검증 규칙은 꽤 정확히 따라 한다. KMS 락아웃 방지까지 재현한다
- 상태는 정말 메모리에만 있다. 재시작하면 전부 사라지고, 포트가 풀릴 때까지 다시 띄울 수도 없다

가장 크게 느낀 건 **문서와 점수 둘 다 그대로 믿으면 안 된다**는 점이다. 둘 다 실제보다 비관적이었다. 하루에 릴리스가 아홉 개씩 나오는 프로젝트라 문서가 구현을 못 따라가는 것 같다.

다음은 회사 CI 에서 실제 계정을 쓰던 테스트를 옮겨볼 차례다. 거기서 깨지는 것들이 이 표와 얼마나 맞는지가 진짜 답일 것이다.
