# Coco 如何接入外部账号与权限系统

**状态：设计建议，未实施。** 代码基线 `17ada3d`。面向桌面端、Runtime 和插件维护者。下文的「受管模式」指由部署方指定身份来源和访问策略的桌面配置，不是新的服务端产品。

**建议：让外部系统证明用户是谁、提供组织关系或回答权限问题。由 Coco 决定使用哪个可信来源，在每次访问时执行限制。业务系统仍须核验最终访问权限。** 个人用户继续免登录；不为此自建用户中心，不引入常驻 HTTP 服务。

## 从一次换账号看边界

用户 A 登录，连接数据源，请 AI 查询项目中的事项。A 可以看负责人，但企业不允许把负责人发给模型。A 在表格里仍能看到这一列；模型请求、工具预览和后续上下文都不能包含它。若某个工具无法可靠地做这种区分，就不向模型开放该工具。AI 建议调整日期，A 采纳，只改变草稿。执行前即使已有批准，若 A 的项目权限刚被撤销，也不能再派发。

A 退出后，B 在同一设备登录。即使两人属于同一组织、能访问同一项目，B 也看不到 A 的会话、草稿、密钥、授权或迟到的结果。若 A 的请求已经发出但没有回执，Coco 必须保留待核实状态，不能因换账号就重发。B 若被指定为审批人，应从独立的审批授权获得必要的差异摘要，而不是获得 A 的整段对话。

这条流程有四个不同的问题：谁在使用 Coco，谁代他执行，用哪条业务连接，谁有权批准。企业登录成功并不意味着业务系统已登录，业务连接可用也不意味着任何工具都能使用它。

## 现状与证据

以下路径除特别注明外均相对 `packages/runtime/src/`。这些行为符合当前个人桌面的假设，不能当作多用户安全保证。

| 路径                                                                                                                     | 已有机制                                                                                        | 接入前要处理的差异                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime.ts:191`、`domain/desktop-owner.ts`、`domain/auth.ts`、`apps/desktop/runtime/index.ts:121`（仓库根）             | 启动时识别历史个人目录，创建本地 `admin`，通过 MessagePort 将 Runtime 服务和主体加入 RPC 上下文 | 不是登录会话。不能在旧端口上替换一个全局用户对象，也不能让受管认证失败后走个人管理员分支                                              |
| `bridge/session-access.ts`、`bridge/index.ts`、`rpc/routes/resources.ts`                                                 | 普通用户按会话归属过滤列表、快照和会话事件；资源入口检查会话                                    | 缺少主体、非用户或管理员时 `canRead` 放行。受管模式要显式限定系统任务和管理员，检查无会话事件及订阅续传                               |
| `rpc/routes/governance.ts:24–143`、`rpc/routes/foundation.ts`、`domain/data-snapshots.ts`                                | 有会话的审批和普通快照可复用会话检查；批准、撤销和核实有各自规则                                | 审计、长期授权、ChangeSet 等列表未统一按主体过滤。无会话记录不能直接视为共享。数据集、任务、统计、搜索和导出也需在分页前限定范围      |
| `domain/plugin-loader.ts:179`、`domain/plugin-connections.ts`、`domain/storage/schema/plugins.ts`                        | 激活时注入连接，密文绑定插件名、包校验值与配置，旧激活不能继续访问                              | `owner` 是插件名。一个数据库中同一插件只有一个连接，密文没有绑定个人空间。`stateDir` 也按插件分配                                     |
| `packages/plugin-shotgrid/src/server/auth.ts:89–113`（仓库根）                                                           | 仅本地交互用户可管理保存的连接；已有 `team` 内存分支                                            | 非 `team` 路径归入 `local`，不能直接新增认证模式。未知主体必须拒绝，不能借用本地连接                                                  |
| `bridge/plugin-tools.ts:69,838`、`domain/resource-schema.ts:52`、`domain/resource-catalog.ts`                            | 兼容旧插件的 `coco-agent` 是 `user` 形态的 viewer；资源通道限制模型字段，按会话和来源核验       | 固定字符串不能证明代理关系。受控写入也会携带此主体，不能把 `scopes` 标签视为统一授权。普通工具正文和 `dataRef` 不自动继承资源字段限制 |
| `rpc/routes/governance.ts:280–314`、`domain/operations.ts`、`domain/operation-tools.ts`、`domain/ui-action-execution.ts` | 直接插件 RPC 检查归属和角色；Agent、UI Action 有各自的预览与审批路径                            | 直接 RPC 的高风险角色检查后调用 `operations.execute`，不等于核销一条针对本次请求的批准。只改其中一条路径会遗漏其他入口                |
| `domain/approvals.ts`、`domain/changesets.ts`、`domain/resource-execution.ts`                                            | 有角色、范围、参数、过期、原值和未知结果保护，具体检查随入口而异                                | 个人管理员可自批。部分 UI 续提还要求执行者具备审批角色。双人审批需分别验证请求、审批与执行，不能简单给申请人加角色                    |
| `domain/scheduled-operations.ts`、`domain/scheduler.ts`、`domain/grants.ts`                                              | 后台主体带任务所有者和可选长期授权，写入会检查授权条件或转待审批                                | 还需复核所有者当前资格、授权范围、连接和后台用途，包括只读任务；不能继承恰好在前台登录的账号                                          |
| `domain/plugin-discovery.ts`、`domain/mcp-policy.ts`、`approval.ts`                                                      | 安装包校验、MCP 确认策略、Pi 工具风险拦截                                                       | 包校验不能证明谁有权签发身份。Node 插件在进程内运行，工具确认也不是文件或进程沙箱                                                     |

### 本地反例

在 Node 24 下对已构建的 Runtime 运行合成实验。使用真实内存 SQLite、会话元数据、审批、审计、长期授权、连接存储和 `createRouterClient(appRouter)`，只注入最小的会话访问桥与测试用密文句柄。没有接入外部身份服务、真实用户目录、系统密钥环或业务站点。

- A 是本地管理员，B 是合成 viewer。只有 A 时目录识别成功；同时写入 A、B 的会话归属后，`resolveDesktopOwner` 拒绝打开。以下实验直接构造 B 的 RPC 上下文，模拟未来错误地复用同一个数据库，并非桌面现有登录流程。
- B 的 `canRead` 对 A 的会话返回 `false`。两条属于 A 的审批中，B 只能列出未绑定会话的一条；B 还列出了 A 的一条审计和一条长期授权。B 无法批准该生产写请求，A 可以批准自己发起的请求。**能列出和能批准是两个独立决定。**
- 同一插件再次激活后，旧句柄失效，新句柄用相同校验值可恢复原连接，更换校验值则失败。接口没有接收登录主体，不能据此证明跨用户隔离。

复现实验见文末。现有用例还可对照 `packages/runtime/tests/` 下的 `runtime.test.ts`、`bridge.test.ts`、`domain-approvals-changesets.test.ts`、`plugin-connections.test.ts` 和 `resource-schema.test.ts`。

## 建议的职责与插件边界

保留四个核心。身份与授权是它们共同使用的 Runtime 规则，不是第五套执行框架。先以内部窄接口验证，不先发布新 SDK 包。

| 角色                   | 可以提供                                                 | 谁作最终决定                                                                           |
| ---------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 身份提供方             | 登录、续期、撤销，返回可验证的身份凭证或可信会话引用     | Main 的受信认证模块校验来源和本次登录事务，建立登录会话；普通插件不能签发主体          |
| 组织目录提供方（可选） | 某个主体在特定组织内的成员关系、版本与有效期             | 宿主按部署配置选择来源；组织关系本身不是授权。外部策略已处理成员关系时无需同步通讯录   |
| 权限提供方（可选）     | 针对具体动作、目标和用途作决定，可收紧字段、要求额外审批 | Runtime 校验决定与请求匹配，执行本地硬限制。已配置为必需的提供方不可用时拒绝受保护操作 |
| 普通业务插件           | 映射业务身份、解析可信目标、报告上游权限和业务约束       | 只能缩小可用范围，不能为自己授予平台权限；业务服务仍须核验实际凭据和目标               |

同一受信适配器可实现多个接口，也可混用，例如一个标准登录提供方加一个独立策略服务。选择权属于部署方，不由对话、URL、普通插件清单或用户可写的插件目录决定。第一版优先支持宿主实现的标准协议和部署方固定的配置。非标准实现须经独立的受管分发、版本固定和撤销流程，不把任意插件导入 Main。认证和策略端的凭证不进入通用插件存储。

**受管启动顺序：** Main 读取受保护的部署配置 → 在未加载业务插件、用户模型密钥与 Pi 会话前完成认证 → 确定个人空间 → 启动绑定该空间的 Utility Process → 开放该代 MessagePort。企业要求登录的部署不允许靠移除插件、断网或更换普通配置文件降级为个人模式。个人版继续使用现有本地启动路径。

标准桌面登录优先使用 OpenID Connect（OIDC），交给成熟客户端实现系统浏览器、授权码和 PKCE（授权码交换证明，使用 S256）。绑定一次性 `state`、`nonce` 和回调地址，验证签发者、签名、受众和有效期，不在桌面分发共享客户端密钥。回调不走普通 App View；取消、重复、超时或旧代回调不能建立新会话。令牌只由受信模块管理，退出时清除本地会话并按上游能力撤销，不承诺退出所有浏览器账号。

### 最小契约草案（非公开 API）

```ts
type Identity = { issuer: string; subject: string; expiresAtMs: number };
type AccessContext = {
  spaceId: string;
  subjectId: string;
  loginGeneration: string;
  executor: "human" | "agent" | "scheduler";
  delegationRef?: string;
};
type AccessRequest = {
  context: AccessContext;
  action: string;
  targetRef: string;
  channel: "desktop" | "model" | "job";
  fields?: readonly string[];
};
type Decision =
  | { effect: "deny"; reasonCode: string }
  | { effect: "allow"; decisionId: string; validUntilMs: number; policyVersion: string };

interface LoginProvider {
  authenticate(transactionRef: string, signal: AbortSignal): Promise<Identity>;
  renew(loginRef: string, signal: AbortSignal): Promise<Identity>;
  revoke(loginRef: string, signal: AbortSignal): Promise<void>;
}
interface DirectoryProvider {
  membership(
    subjectId: string,
    organizationRef: string,
    signal: AbortSignal,
  ): Promise<{
    groups: readonly string[];
    revision: string;
    validUntilMs: number;
  }>;
}
interface PolicyProvider {
  decide(request: AccessRequest, signal: AbortSignal): Promise<Decision>;
}
```

这里只表示分工。`Identity` 是受信模块完成验证后的内部结果，不接受普通插件自报的 JSON。宿主从外部 `(issuer, subject)` 映射稳定 `subjectId`，从部署边界、已验证组织和用户映射不透明 `spaceId`。同邮箱、同名、不同签发者或不同组织不能自动合并。组织是访问边界，不等同于业务项目或资源工作区。无组织的个人使用本地空间。`loginGeneration` 是每次登录新建的代次，不是 Pi 对话 ID，也不能代替权限复核。

Runtime 从调用通道生成 `AccessContext`。代理与任务必须另有可核验的委托，绑定所有者、用途、范围、到期时间和撤销状态；任务使用单独的授权生命周期，不能保存人的登录令牌。`targetRef` 指向宿主解析的插件、操作、稳定业务目标、连接版本及必要的参数摘要，外部适配器只接收决策所需的最少事实。不能把模型给出的 `scope` 当作证据。示例决定只允许或拒绝整个精确请求，不能扩大字段集；需要裁列时先分别授权或使用明确的批量协议。无法执行的附加条件按拒绝处理。

### 在哪里检查

1. **发现和读取。** 根据授权过滤能力目录，但调用时仍检查。对会话、事件、缓存命中、详情、分页、历史回放和导出分别检查归属与当前读权。先约束查询范围，再计算总数和分页。没有归属证据的记录不向受管客户端公开。
2. **送给模型。** 单独授权 `model.share`，取用户读权、代理委托、模型目的地策略、插件公开字段的交集。覆盖普通工具正文、预览、错误、附件、回执及 Pi 历史上下文。JSONL 仍是正文唯一来源；撤权后若不能证明历史可以安全重放，阻止该轮外发，不改写原始历史。
3. **预览、批准、派发。** 分别检查 `operation.preview`、`approval.resolve`、`operation.execute`。在现有操作、资源私有动作、Agent、定时任务和直接插件入口复用同一决策逻辑。高风险业务写入统一复用现有受控执行；设置连接等本机控制动作单独声明、仅允许交互用户。审批证据绑定请求人、空间、委托、目标、连接版本、规范参数、原值、策略及期限。需要双人批准时禁止同一主体自批，执行者不必因此获得审批权。
4. **等待和恢复。** 对外部读取返回、模型发送、审批续提和实际派发前复核代次、授权、目标与连接。失效时拒绝新派发，丢弃迟到展示结果；已发出的请求仍在原空间结算，不能证明结果时记 `unknown`，不自动重试。外部策略超时、版本不明或撤权消息丢失时不能依赖无限期缓存。最终核验与业务写入之间的竞争只能由上游条件写或可信执行服务解决。
5. **审计。** 记录空间、实际用户、执行方、委托、插件、目标摘要、决策版本、审批人、ChangeSet 和结果，拒绝也要有原因码。不记录令牌、原始断言或整段业务正文。跨人查看审计和核实未知结果是独立权限。

## 数据隔离与迁移

**首选一个活跃账号对应一个独立数据目录和 Runtime。** 这比在现有每张表补用户列更容易覆盖 JSONL、文件、内存、事件、插件状态和模型密钥。代价是换账号需要重启 Runtime，且不会自动得到团队共享审批。暂不支持多账号同时在线。

- 保留现有个人目录、所有者和 v6 数据库。首次企业登录新建空空间，绝不把原个人目录自动认领给首位登录者。混合目录仍拒绝；不搬运旧密钥、授权、待批请求或未知执行记录。需要导入业务历史时另行定义归属验证。
- 每个空间隔离 `coco.sqlite`、Pi `agent/`、模型凭据、插件状态、工作目录、附件、快照、备份、MCP 配置和后台任务。Main 同时管理窗口、资源协议、临时文件授权与 Renderer 存储分区；仅修改 `DATA_DIR` 不能隔离浏览器存储和旧窗口。
- 独立库下可暂时保留每插件一条记录，但受管连接密文还要绑定空间、主体、用途和插件安装身份。不同空间复制密文也必须失败。若以后确需一个插件多条连接，再引入稳定连接 ID 和唯一约束，按 Drizzle Code First 增量迁移，不改已发布的 SQL。业务脚本账号若比人权限更宽，须由可信服务约束，不能把共享高权限密钥下发到桌面。
- 切换时先冻结入口并使旧代失效，再中断流、订阅、任务和未派发动作，销毁旧 Renderer，清理应用缓存及临时授权，关闭旧端口与 Runtime；完成隔离后再启动下一空间。清理失败停在锁定状态。退出后默认暂停后台任务；无人值守执行另需独立授权和可信执行环境。
- **分库会分开未知结果锁。** 同一远端目标可能从不同账号、不同机器访问。跨空间写入开放前，必须有上游幂等与结果查询、共享执行账本或等效的权威协调机制。不能只给原目标锁加用户前缀。缺乏证据时保持只读；双人审批同样需要共享权威记录，不能复制本地 SQLite 作为批准。

**威胁边界：** 目录隔离和系统密钥环保护正常应用内的切换，不是同一操作系统用户下的恶意代码隔离。受管模式应限制可加载插件、MCP、Hooks、Skills、文件和 Shell 工具，不能靠风险正则或用户点确认替代沙箱。若需要抵抗被修改的客户端或本机管理员，最终权限、不可篡改审计、共享批准和重要写入必须由可信远端实施，或采用操作系统级隔离。Coco 不必为此自建服务。

## 分阶段验收

| 阶段                    | 交付与通过条件                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. 无登录的内部授权边界 | 保持现有个人体验，以合成身份接入统一决策点。逐条覆盖 RPC、模型工具、资源私有操作、插件直调、MCP 和任务。相同目标的拒绝在每个入口都产生零业务调用；列表和事件不泄漏其他主体数据 |
| B. 受管空间生命周期     | 假身份提供方完成 A → B → A、同名不同签发者、同人不同组织、重启、过期、离线、密文复制及迟到响应测试。旧端口、旧授权和旧回调全部失效，个人历史原样保留                           |
| C. 首个真实只读接入     | 选择一个标准身份来源和一个可替换策略适配器。验证登录取消、撤权、策略服务故障、字段可看不可外发、历史重放、无权数据不进入模型请求。真实站点和模型另行授权                       |
| D. 受控写入与跨人协作   | 有权威执行和审批证据后，测试同人自批、权限在审批后变化、连接切换、任务授权撤销、跨账号未知结果和重复提交。未满足时不开放相应写入                                               |

第一步不改公开插件接口。等两个不同来源通过同一套测试，再评估 SDK 的可选版本化扩展。不能假定所有旧插件都理解新的主体类型；旧 JS 插件继续用于个人模式，未验证委托语义的插件不进入受管模式。

## 方案依据

- [OpenID Connect Core §5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)、[RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html)、[RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html)：主体标识、原生客户端浏览器登录和 OAuth 安全要求。[Better Auth Electron](https://www.better-auth.com/docs/integrations/electron) 可作为已有该服务时的适配参考，不作为桌面必需依赖。
- [SCIM RFC 7644](https://www.rfc-editor.org/rfc/rfc7644.html) 适合用户和组的供应、同步；不替代登录或逐次授权。首版不在桌面同步完整目录。
- [OWASP 授权指南](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) 建议默认拒绝、每次请求检查。[OPA](https://www.openpolicyagent.org/docs/integration) 适合按上下文求策略决定，[OpenFGA](https://openfga.dev/docs/concepts) 适合对象关系判断。已有权限服务可直接适配；不要求同时部署这些组件。以上只核对公开资料，未做服务联调。

## 复现实验

从仓库根执行 `pnpm build:runtime`，再进入 `packages/runtime`，将下方 JavaScript 作为 `node --input-type=module` 的标准输入。断言刻画基线而非目标权限；落实隔离后应替换为拒绝跨主体读取的回归测试。

```js
import assert from "node:assert/strict";
import { createRouterClient } from "@orpc/server";
import { appRouter } from "./dist/rpc/router.js";
import { SessionMetaStore } from "./dist/session-meta.js";
import { SessionAccess } from "./dist/bridge/session-access.js";
import { openDomainDb } from "./dist/domain/storage/db.js";
import { createPluginConnections } from "./dist/domain/plugin-connections.js";
import { createPersistentApprovalStore } from "./dist/domain/approvals.js";
import { createAuditLogger } from "./dist/domain/audit.js";
import { createStandingGrantStore } from "./dist/domain/grants.js";
import { resolveDesktopOwner } from "./dist/domain/desktop-owner.js";
import { localPrincipal } from "./dist/domain/auth.js";

const db = await openDomainDb({ dbPath: ":memory:" });
try {
  const meta = new SessionMetaStore(db);
  const access = new SessionAccess(meta);
  const a = localPrincipal();
  const b = { ...a, actorId: "fixture-b", roles: ["viewer"], scopes: [] };
  meta.set("chat-a", { ownerActorId: a.actorId });
  assert.equal(access.canRead("chat-a", b), false);
  assert.equal(access.canRead("chat-a", a), true);
  assert.equal(resolveDesktopOwner(db), a.actorId);
  meta.set("chat-b", { ownerActorId: b.actorId });
  assert.throws(() => resolveDesktopOwner(db), /混合身份/);

  const audit = createAuditLogger(db);
  const approvals = createPersistentApprovalStore(db);
  const grants = createStandingGrantStore(db);
  const bridge = {
    canReadSession: access.canRead.bind(access),
    assertSessionAccess: access.assert.bind(access),
  };
  const rpc = createRouterClient(appRouter, {
    context: { principal: b, bridge, audit, approvals, grants },
  });
  audit.record({ actorId: a.actorId, sessionId: "chat-a", action: "fixture.read", outcome: "ok" });
  grants.create({
    ownerActorId: a.actorId,
    allowedOperationIds: ["fixture.read"],
    allowedScopes: ["fixture"],
    maxRiskLevel: "read",
    maxAffectedRows: 1,
    ttlMs: 60000,
  });
  const request = {
    kind: "operation",
    ownerActorId: a.actorId,
    requesterActorId: a.actorId,
    targetScope: "fixture",
    riskLevel: "prod_write",
    canonicalArgsHash: "fixture",
  };
  approvals.create({ ...request, sessionId: "chat-a" });
  const other = approvals.create(request);
  const visible = await rpc.approval.list();
  assert.deepEqual(
    visible.map((r) => r.approvalId),
    [other.approvalId],
  );
  assert.equal((await rpc.audit.list()).length, 1);
  assert.equal((await rpc.grant.list()).length, 1);
  const decision = { approvalId: other.approvalId, targetScope: "fixture", decision: "approve" };
  await assert.rejects(rpc.approval.resolve(decision), /approver/);
  assert.equal(approvals.resolve({ ...decision, actor: a }).status, "approved");

  const vault = new Map();
  const store = createPluginConnections(db, async (action, value) => {
    if (action === "open") return vault.get(value);
    const key = String(vault.size);
    vault.set(key, value);
    return key;
  });
  let current = 1;
  const activate = (id, checksum) => store.forActivation("fixture", checksum, () => id === current);
  const first = activate(1, "a".repeat(64));
  await first.save({ account: "test" }, "fixture");
  current++;
  await assert.rejects(first.load());
  assert.equal((await activate(2, "a".repeat(64)).load()).settings.account, "test");
  current++;
  await assert.rejects(activate(3, "b".repeat(64)).load());
  console.log("fixture checks passed");
} finally {
  db.close();
}
```
