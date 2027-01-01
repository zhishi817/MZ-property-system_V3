# Feature Regression Registry

本文件只保存当前有效的业务不变量、责任范围、测试映射和最近一次完整验证索引。

## FR-073：后台房源归档三态与待核查标签（MZ-169）

- **维护责任范围：** web / backend
- **最后审查日期：** 2026-12-30
- **状态：** active

### 业务保护规则

- 房源管理默认列出未归档和归档状态为空的房源。打开「显示归档」后再列出明确归档的房源，关闭后恢复默认。只有归档状态为空的房源在房号旁显示「待核查」，切换和刷新后仍须保留。
- 仅管理页显式请求待核查项。其他无参数读取维持原结果。官网不公开归档状态为空的房源。

### 跨层适用范围

- **客户端：** 后台房源列表、显示归档开关和标签。
- **后端：** 房源列表的 include_pending_review 参数。原有权限不变。
- **一致性：** 空值须保留到页面，不能转成已归档或未归档。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 管理页三态和标签 | `frontend/src/app/properties/propertiesArchivedDisplay.test.ts` | shows both null rows with labels independently of the archive toggle，合成响应下验证 4→6→4 和两个待核查标签 | partial | `npm run test --prefix frontend -- --run src/app/properties/propertiesArchivedDisplay.test.ts --coverage.enabled=false` |

### 验证策略

- 浏览器回归与真实隔离 PostgreSQL 登录联验分开记录。旧响应顺序仍由 FR-055 保护。

### 最后验证

- **CRL：** root/CRL-20261223-002
- **Commit：** not committed
- **日期：** 2026-12-30，浏览器回归 2/2 含原用例，独立合成联验后台 1/1、官网 5/5。未提交询单，未验生产。

### 相关 CRL

- root/CRL-20261223-002。

### 非保护范围

- 不涉及归档写入、历史数据回填或角色权限调整。

## FR-063：区域检查行按卡面清洁员相邻且保存语义不变（MZ-143）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-22
- **状态：** active

### 业务保护规则

- 后台 `/task-center` 的普通 `region` 检查行在同一检查员行内，按卡面实际显示清洁员让同一清洁员的任务相邻；不得跨检查员行归拢，也不得把一行的卡移入另一行。
- 显示投影继续保留急单醒目标记、清洁顺序、筛选、刷新和窄屏顺序；卡面清洁员缺失时不得猜人或把检查员改当清洁员。
- 显示归拢只改变本行的视觉邻接。拖放保存继续绑定原任务身份、源序位和既有保存合同，不因视觉分行把卡插到错误业务位置，不新增派工、状态、顺序号、合并关系或保存字段。

### 跨层适用范围

- **客户端：** 任务安排普通 `region` 检查行的显示投影及其既有拖放位置换算。
- **后端：** 无变化；继续使用既有 task-center day 读取和 save-board 保存合同。
- **一致性：** 显示只在同一检查员行内按卡面清洁员投影；保存仍以原任务集合和原业务顺序为准，显示顺序不成为新的持久化事实。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 区域行同清洁员相邻、不同检查员不串行、急单／清洁顺序、筛选、刷新、窄屏和第二视觉行保存位置 | `frontend/src/app/task-center/taskCenterRegionInspectorCleanerDisplay.test.ts` | 实际 Next `/task-center` 使用三条 `TEST-` 合成检查员行；核对同一行卡面清洁员相邻、另一行不受影响、筛选、刷新与 720px，再在 1440px 的 3/3/1 布局把独立 X 卡拖到第二视觉行空白处，只允许一次 loopback 保存并核对八张卡的完整 `item_order`；外部请求和页面错误为 0 | sufficient | `npm run test --prefix frontend -- --run src/app/task-center/taskCenterRegionInspectorCleanerDisplay.test.ts --coverage.enabled=false` |
| 既有 `final_group` 拖放保存语义不回退 | `frontend/src/app/task-center/taskCenterCleanerMixedAssigneeDisplay.test.ts` | 既有实际页面回归继续验证最终分组的拖放保存；该文件逐字节未改，只作相邻旧行为守卫，不覆盖普通 `region` 行的第二视觉行拖放 | partial | `npm run test --prefix frontend -- --run src/app/task-center/taskCenterCleanerMixedAssigneeDisplay.test.ts --coverage.enabled=false` |

### 验证策略

- Tracked 区域行用例在精确旧 Dev 上必须因交错顺序失败，在候选上验证同一检查员行内的显示投影、不跨检查员、显示标签，并通过真实页面拖放触发一次隔离 save-board 请求，核对完整来源折叠顺序及 `item_order`。
- 第二视觉行拖放保存另由固定 QA 的独立实际 Chromium 合成页面 3/3 证明，检查 save-board `item_order` 与旧版一致。Miranda 于 2026-12-22 23:40 AEDT 已批准只在同一个新增区域回归内增加该检查；前端开发正控为旧错误业务页 1/1 红、当前候选 1/1 绿和相邻旧回归合跑 2/2。固定 QA 随后对新测试指纹独立重跑，坏页 1/1 在成功 Fake 保存后的完整顺序断言失败、返工页 1/1 通过，证明该 tracked 检查实际命中第二视觉行保存错误。
- 正常样本使用 loopback 合成身份和数据，外部请求、正式数据库写入及页面错误为 0；不得连接生产或用未核实样本扩张结论。

### 最后验证

- **CRL：** root/CRL-20261222-006
- **Commit：** not committed
- **日期：** 2026-12-22；固定 QA 已对补强前候选完成区域行显示 6/6、拖放保存 3/3和两条浏览器回归 2/2。23:40 获批后，唯一新增测试补入第二视觉行保存断言；开发侧首轮错误业务页 1/1 在完整顺序断言处失败，当前候选 1/1、与既有 `final_group` 回归合跑 2/2、TypeScript 均 exit 0。固定 QA 又独立绑定新测试 SHA-256 `a8014dbe763a061665350481e92eb8a83d975fb2798ef747acc0609974b309c6`：坏页 1/1 在 Fake 200 后仍因 X 位于 C1 前失败，返工页 1/1 因 X 位于 C1 后通过，0 跳过，租约和 Next 均释放。第二组实际样本只核实前五张，其余四张未纳入结论；正式 Fast／Full、Hosted CI、生产和部署均未验证，真实 index 未暂存。

### 相关 CRL

- root/CRL-20261222-006。
- root/CRL-20261218-001（既有 MZ-143 生产卡型相邻显示跟进；历史单元不改）。

### 非保护范围

- 不改变检查员或清洁员派工、权限、任务来源、业务状态、合并关系、后端接口、数据库、App、官网或正式数据；不宣称未核实的全部样本已通过。
- 当前 tracked 区域回归使用 Fake HTTP 200 和 loopback 合成载荷保护第二视觉行保存位置，不证明真实后端持久化、生产数据或全部未核实样本；开发绿灯不能替代固定 QA 独立绑定、正式提交门禁或 Hosted CI。

## FR-062：任务安排维修待办卡控件不越界（MZ-191）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-22
- **状态：** active

### 业务保护规则

- 后台 `/task-center` 的未派工维修待办卡在桌面四列和窄屏单列布局中，状态、详情和「选择执行人」控件必须完整位于卡片边界内；不得通过裁剪隐藏可操作内容。
- 「选择执行人（不安排则保持待分配）」必须全文可见；空间不足时允许在控件内换行且控件高度随内容增长，不得以省略号替代正文。「待分配」状态、选择执行人及统一「保存安排」能力保持可见可用；布局修复不得改变待办来源、派工目标、任务 ID、保存载荷或权限。

### 跨层适用范围

- **客户端：** 任务安排「退房日房源待办」中维修卡的响应式 Grid 收缩和现有控件可用性。
- **后端：** 无变化；继续使用既有任务安排读取与保存合同。
- **一致性：** 页面展示与保存都绑定卡片原任务 ID；响应式宽度变化不改变派工对象或业务状态。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 桌面／窄屏外边界、DOM 文案、选择执行人和保存载荷 | `frontend/src/app/task-center/taskCenterPropertyFollowupCardLayout.test.ts` | 实际 Next `/task-center` 页面使用 `TEST-` 合成未派工维修卡；量测卡片、状态、详情和下拉外边界，再选择合成执行人并捕获同任务保存载荷；外部请求与页面错误均为 0。该既有本单回归未量测文字视觉裁剪，不能单独证明占位全文可见；外边界与保存覆盖充分，但完整业务规则只登记为部分覆盖 | partial | `npm run test --prefix frontend -- --run src/app/task-center/taskCenterPropertyFollowupCardLayout.test.ts --coverage.enabled=false` |

### 验证策略

- 使用本机 loopback、合成管理员会话和合成维修待办运行实际 Chromium 页面。tracked 新用例在旧样式必须因控件右缘越过卡片而失败，候选在 1440px 与 720px 视口均转绿，并实际完成选择与保存。另以仓外临时浏览器量测核对占位的 computed style、实际文字范围、控件高度和截图；旧省略规则必须裁剪，修订候选必须全文可见。临时量测不是正式门禁，仍须固定 QA 独立复验；不得连接生产、读取真实待办或写入数据库。

### 最后验证

- **CRL：** root/CRL-20261222-002
- **Commit：** not committed
- **日期：** 2026-12-22；首轮固定 QA 确认外边界与保存通过，但 1440px 的长占位被省略，候选 NO-GO。当前修订候选由固定 QA 重新绑定同一 SCSS、tracked 回归和 FR：真实 Chromium 在 1440px 保持四列并显示两行全文，在 720px 单列显示全文；两档控件均不越界，选人只保存目标维修事项且刷新后保持，实际页面 1/1、exit 0。随后同一候选以单 worker 完整运行 frontend，76/76 files、409/409 tests、exit 0，本单和 MZ-143 均实际执行 1/1。开发阶段默认调度曾因 MZ-143 浏览器 lease 75 秒超时为 408/409、exit 1，该历史事实保留但不代表最终候选失败。tracked 回归仍登记为 `partial`，因为它不单独量测文字视觉裁剪；全文可见由固定 QA 的独立真实浏览器几何与截图补足。Hosted Fast／Full、production、其他浏览器和低于 720px 均未验证。

### 相关 CRL

- root/CRL-20261222-002。

### 非保护范围

- 不改变维修待办内容、按钮文案、派工规则、保存合同、权限、后端、App 或其他卡片业务；本地合成页面通过不代表生产已验收。


## FR-061：任务安排已挂钥匙绑定当前入住卡（MZ-190）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-22
- **状态：** active

### 业务保护规则

- 后台 `/task-center` 的纯入住卡在「已挂钥匙」控制附近直接显示该卡的房源短码和自身入住日；不得用当前看板日期代替卡片日期。
- 用户勾选时使用既有同权限活动清洁任务读取核对同房入住卡。同房还存在另一张未挂钥匙、未完成的入住卡时必须二次确认；对方日期不可读也要提示「日期未读取」，不能按没有另一张卡放行。当前卡任务 ID、房源或入住日不明确，或读取失败／载荷无效时，保持未勾选并关闭操作。
- 取消二次确认不产生保存写入；确认并应用后，既有统一保存合同只提交当前卡的 `inspection_action_task_id`。成功提示继续显示同一房源短码和入住日。
- 只有本页面本次成功 `set_keys_hung` 响应返回、且属于同一目标任务的短期回执，才允许同一卡执行 `clear_keys_hung`；刷新不得签发、重建或替换回执，缺回执时服务器已挂钥匙状态只读。
- 安全撤销发生 `409 keys_hung_undo_conflict` 时废弃失效回执、刷新并显示服务器真实状态；结果未知时保留原回执但仍先刷新。两种情况均不得自动重试、不得取得新版本覆盖他人后续操作。

### 跨层适用范围

- **客户端：** 纯入住任务详情里的目标身份、同房活动入住卡只读核对、条件确认、成功响应回执的页面内保存、安全撤销及冲突／未知结果刷新。
- **后端：** `POST /task-center/save-board` 增加可选 `keys_hung_undo_receipt`、成功响应 `keys_hung_undo_receipts[]` 和专用 `409 keys_hung_undo_conflict`；权限、状态含义、旧客户端无回执路径和正常提前挂钥匙保持不变。
- **一致性：** 写入目标来自当前卡既有动作 ID；跨日期核对来自有效活动任务，不从当前筛选后的单日看板推断其他卡不存在。撤销回执绑定任务与锁定行版本，刷新只读取状态而不提升为新撤销凭据。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 卡自身房源／日期、同房跨日确认、取消零写入、当前 ID 保存及成功反馈 | `frontend/src/app/task-center/taskCenterKeysHungGuard.test.ts` | 实际 Next `/task-center` 页面使用 `TEST-` 合成管理员、两张同房跨日入住卡和一张异房卡；看板日期与卡日期故意不同；先取消再确认，捕获保存载荷并校验只含当前卡，外部请求与页面错误均为 0；本条未直接自动断言新增安全撤销协议 | partial | `npm run test --prefix frontend -- --run src/app/task-center/taskCenterKeysHungGuard.test.ts --coverage.enabled=false` |
| 同一卡成功回执与并发安全撤销 | `backend/scripts/tests/test_mz190_keys_hung_undo_pg_integration.ts` | 隔离 PostgreSQL 中实际挂钥匙返回精确回执；匹配回执可撤销，后续合法操作使旧回执 409 且零写入，跨卡回执同样 409 且零写入 | sufficient | `npm run test:mz190-keys-hung-undo:pg --prefix backend` |

### 验证策略

- 使用本机 loopback、合成管理员会话和只读活动任务响应运行实际 Chromium 页面；后端版本守卫使用一次性 loopback PostgreSQL。新用例在旧页必须因缺少当前目标展示而失败，候选转绿后再由默认 frontend 测试入口确认自动收集。配对开发预检另以仓外观察脚本核对缺日期、缺回执、匹配回执、409 和未知结果，但它不代替仓内回归或固定 QA；不得连接生产、读取真实任务或写正式数据库。

### 最后验证

- **CRL：** root/CRL-20261222-001、root/CRL-20261222-003
- **Commit：** not committed
- **日期：** 2026-12-22；配对候选实际 Chromium 六场景通过，原网页专项 1/1、前端全套 409/409、前后端 TypeScript 及七项后端既有专项通过；后端新增 PG 回归沿用精确后端候选的旧红／新绿证据。固定 QA 已在同一精确八路径候选上独立完成真实 Chromium 页面 5/5 和隔离 PostgreSQL 1 个场景／3 个守卫结果，均 exit 0；真实账号、Hosted Fast／Full 和生产仍未验证。

### 相关 CRL

- root/CRL-20261222-001。
- root/CRL-20261222-003。

### 非保护范围

- 不证明 12 月 21／22 日历史状态变化的事故根因；不改变合法提前挂钥匙、权限、排班、状态、日期或通知规则。页面内安全撤销仍走既有统一保存流程，不提供无回执撤销、跨页面／重开后恢复回执、自动重试或覆盖服务器更新。


## FR-060：任务安排房源待办按派工状态分区并显示当日排班（MZ-188）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-21
- **状态：** active

### 业务保护规则

- 后台 `/task-center` 的「退房日房源待办」把每一条当前可见事项只放入一个区：有待办执行人的事项进入上方「已派工」，没有待办执行人的事项进入下方「未派工」；两区各自显示标题、事项数并可独立展开／收起，默认沿用当前可见状态而不把任一区预先收起。
- 每区继续按区域→房源→维修／深度清洁／日用品分组，同类事项继续按原提交时间从旧到新；同一房源可以因不同事项同时出现在两区，但单个事项不得重复或丢失。
- 每张待办卡在「待处理」状态下显示所选日期同一房源的「清洁：姓名｜检查：姓名」；任一岗位没有安排时只对该岗显示「没安排」。排班必须从页面已经取得的完整所选日期任务名单计算，不因搜索过滤隐藏排班来源，并随所选日期更新。

### 跨层适用范围

- **客户端：** 只改变任务安排房源待办的显示投影、区块收起状态和既有同日排班信息展示；待办执行人选择、保存载荷及真实任务顺序不变。
- **后端：** 无变化；继续通过既有 task-center day 响应提供所选日期完整授权任务和房源待办，不新增接口、查询或权限。
- **一致性：** 分区只读取各待办自身 `assignee_id`，排班只读取同一响应中相同房源的清洁任务；两者不互相改写，也不把清洁／检查人员当作待办执行人。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 已派／未派顺序与计数、独立收起、单项唯一、同房跨区、既有分组顺序、完整日期排班及换日更新 | `frontend/src/app/task-center/propertyFollowupAssignmentSections.test.ts` | 实际 Next `/task-center` 页面使用全 `TEST-` 合成身份／任务；验证两区及同房跨区、六条事项不重不漏、区域／房源／类别／时间顺序、搜索隐藏排班来源后姓名仍在、两种单岗缺失和次日姓名更新；宽窄屏留图，非 loopback、业务写入和页面错误均为 0 | sufficient | `npm run test --prefix frontend -- --run src/app/task-center/propertyFollowupAssignmentSections.test.ts --coverage.enabled=false` |

### 验证策略

- 同一真实页面用例在旧 Dev 上必须因没有已派／未派区块而失败，候选必须通过全部显示、过滤、换日和隔离断言；再与 MZ-179 真实页面分组回归共同运行，并由默认 frontend 全套证明新用例被现有 Fast／Full 前端测试链自动收集。固定测试岗已在精确候选上独立复验旧红／新绿和真实合成登录页面，不以开发侧合成页面自测代替验收。

### 最后验证

- **CRL：** root/CRL-20261221-003
- **Commit：** not committed
- **日期：** 2026-12-21；本地实际 Chromium 同一新增用例在旧 Dev 0/1 失败、候选 1/1 通过；与 MZ-179／既有任务中心显示专项合跑 20/20，通过 TypeScript、lint、frontend 全套 76/76 files、409/409 tests 和 production build 96/96。固定测试岗独立核对旧版 0/1 失败、候选 1/1 通过，并以合成 admin 从真实 `/login` 进入同一 `/task-center` 候选完成页面 5/5；以上只使用 loopback 与合成数据。真实账号／后端、远端 CI、生产和部署未验证。

### 相关 CRL

- root/CRL-20261221-003。

### 非保护范围

- 不涵盖房源待办执行人写入、跨日／完成／生命周期、清洁／检查派工规则、权限、后端、数据库、MZ-180、官网、App、真实账号、生产数据或部署；本地合成页通过不代表独立验收或上线。


## FR-059：检查安排冲突只显示可读房源短码和实际检查日（MZ-189）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-21
- **状态：** active

### 业务保护规则

- 后台 `/task-center` 保存安排收到 `inspection_assignment_property_date_conflict` 时，弹出提示和站内通知必须显示同一条可读文案：使用该冲突返回的 `property_id` 精确映射已授权页面数据中的房源短码，并使用返回的 `service_date` 作为实际检查日。
- 映射先查本次保存前未被搜索过滤的同页任务，再查页面已经加载的授权房源目录；不得新增查询、猜测其他房源、显示内部 UUID，或用当前看板日期替代冲突返回的检查日。无法映射时明确显示「房源短码未能读取」并保留可用的返回日期。
- 冲突仍由服务端拒绝；页面不自动重试、不清除未保存状态，也不改变同一房源同一检查日期只能安排一位检查员的既有规则。正常保存和其他错误处理保持原行为。

### 跨层适用范围

- **客户端：** 任务安排保存失败文案只对精确冲突 code 使用结构化字段和既有授权页面数据；toast 与站内通知复用同一次格式化结果。
- **后端：** 无变化；继续返回既有 HTTP 409、`code`、`property_id`、`service_date` 和检查员字段，并负责一位检查员冲突规则。
- **一致性：** 用户看到的房源与日期来自同一份服务端冲突身份；展示映射不改变保存载荷、检查员安排或服务端状态。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 未过滤任务映射、授权目录映射、未知房源安全回退、API 日期、双提示一致和未保存重试边界 | `frontend/src/app/task-center/taskCenterInspectionConflictDisplay.test.ts` | 实际 Next `/task-center` 页面使用 `TEST-` 合成任务；把目标卡从显示筛选中隐藏后连续接收三次 409，核对两种已授权映射和未知 ID 回退，toast／站内通知一致且无 UUID；非 loopback、非目标写入和页面错误均为 0 | sufficient | `npm run test --prefix frontend -- --run src/app/task-center/taskCenterInspectionConflictDisplay.test.ts --coverage.enabled=false` |

### 验证策略

- 固定 QA 的精确旧 Dev 真实 Chromium 复现负责证明旧提示在 toast 和站内通知均暴露 UUID，且正常 200 保存仍可回读；仓库新增用例负责同一真实页面接线、结构化 409 映射、筛选隐藏边界和安全回退。候选必须在旧代码上因 UUID 文案失败、在新代码上通过，并由默认 frontend 全套确认用例被 Fast／Full 现有命令链发现。

### 最后验证

- **CRL：** root/CRL-20261221-002
- **Commit：** not committed
- **日期：** 2026-12-21；精确 Dev 的固定 QA 真实 Chromium 旧表现 2/2 复现；同一新增实际页面用例在旧 Dev 1/1 失败、候选 1/1 通过，固定 QA 再以合成登录实点正常 200 与冲突 409 两条流程 2/2，通过 toast／站内通知一致、无 UUID、API 检查日及 409 后原检查员保留。开发侧 frontend 全套 76/76 files、409/409 tests 通过。以上均为 loopback 合成身份／数据；真实后端数据库／账号、远端 Fast／Full、生产和部署未验证。

### 相关 CRL

- root/CRL-20261221-002。

### 非保护范围

- 不涵盖服务端防重规则、权限、排班写入、数据库、通知投递、其他错误 code、官网、App、真实账号、生产数据或部署；本地合成 409 只验证页面展示，不证明正式后端或数据库实现。


## FR-058：未完成内部维修取消派工保留原事项与日期（MZ-187）

- **维护责任范围：** backend + web
- **最后审查日期：** 2026-12-21
- **状态：** active

### 业务保护规则

- 具备既有任务派工权限的人员可在任务安排中清空未完成内部维修的执行人；动作只把同一维修来源退回待派工，保留事项、维修 ID 和所选日期，不删除、不完成、不改期。
- 清空前维修已有 ETA 时继续使用该日期；旧数据仅在工作任务投影保存日期时，清空前把同一服务端日期补到维修来源，确保同一维修 ID 仍能在原日期页面回读。
- 重复提交已完成的取消派工是无变化操作，不重复写维修工作流审计。已完成、待审核、外部维修和其他房源待办不使用本合同。

### 跨层适用范围

- **客户端：** 任务安排继续通过既有 `assignee_assignment_action='unassign'` 保存，不新增权限、状态或日期字段。
- **后端：** `save-board` 在原事务及来源行锁内更新内部维修来源、投影和一条 `unassigned` 审计；写 helper 位于物化／写入区域，`loadPropertyFollowupCandidates` 只读投影边界内不得出现写语句；普通维修工作流、审核、完成、取消和外部维修合同不变。
- **一致性：** 维修来源是执行人和日期的权威；仅本入口明确取消派工时允许保留已选日期，其他待派工投影原有清日期规则不变。
- **通知：** 沿用既有 `WORK_TASK_UPDATED`／`work_task_updated` 合同；仅执行人变化时显式接收者为旧执行人和新执行人，取消派工因新执行人为空而只保留旧执行人，不新增通知规则。现有隔离证据只验证接收者计算并明确屏蔽投递，不代表真实消息已送达。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 普通 ETA、仅投影日期、重复提交后的业务状态、原日期回读和非目标类型不变 | `backend/scripts/tests/test_mz187_maintenance_unassign.ts` | 两条合成内部维修分别覆盖来源 ETA 与投影日期；核对来源／投影、重放后的状态、清空后同 ID 原日可见和非目标不变；本用例不读取 `maintenance_workflow_events`，不证明事件唯一性 | partial | `npm run test:mz187-maintenance-unassign --prefix backend` |
| 任务中心房源待办投影保持只读，MZ-187 写 helper 不落入读取边界 | `backend/scripts/tests/test_maintenance_workflow_schema_contract.ts` | 截取 `loadPropertyFollowupCandidates` 到写入锁函数的只读区，拒绝 INSERT／UPDATE／DELETE／DDL | partial | `npm run test:maintenance-workflow-schema --prefix backend` |

### 独立证据（不属于仓库自动回归映射）

- 固定 QA 对 `task_center.ts` SHA-256 `9f337e7993b1e4a859f722e25835c5bb8648ff941ad272abb9e82d61c768721d` 独立复验：精确旧 Dev 的同一 HTTP 专项进入第 1/4 后返回 `maintenance_unassign_not_supported`／HTTP 500、exit 1；候选 4/4、exit 0。真实 Chromium 使用合成登录完成清空、保存、刷新四个检查点，原 ID／日期／事项仍在且执行人为空。
- 仓外一次性 PostgreSQL 16.15 runner 绑定同一源码 SHA，56/56 断言、exit 0；直接查询 `maintenance_workflow_events`，两条目标各只有一条 `unassigned` 事件，两次重放不增加事件。该 runner 不是仓库自动回归，且未执行真实通知投递。
- 正式 Root Fast／Full 在平台标准窄命令权限下分别 exit 0；两轮 frontend 均为 75/75 files、408/408 tests，6 条 Chromium 均实际执行通过。Full 的 production build 成功，并在精确 App Dev 配对层完成 8/8 suites、167/167 tests 及 101/101 suites、1192/1192 tests。

### 验证策略

- 仓库自动回归负责证明精确旧 Dev 的实际 `save-board` 拒绝、候选 4/4 的来源／投影／日期／重放状态及非目标保护；它不查询事件表。事件唯一性和重放不增事件由独立真实 PG runner 查询证明；只读 schema 门禁约束写 helper 的位置；固定 QA 的 Chromium 证据覆盖单张仅投影日期维修卡的正常清空、保存和刷新。

### 最后验证

- **CRL：** root/CRL-20261221-001
- **Commit：** not committed
- **日期：** 2026-12-21；固定 QA 已绑定当前源码 SHA：旧 Dev 同一专项在第 1/4 以 HTTP 500 拒绝，候选 4/4 通过；真实 Chromium 合成登录的清空、保存、刷新四检查点通过。独立 PostgreSQL 16.15 runner 56/56 通过并直接核对两条唯一事件及重放不增事件。正式 Root Fast／Full 均 exit 0，精确 App 配对 Fast 167/167、Full 1192/1192；真实消息投递、现场账号、生产角色／RLS／触发器、完整历史迁移和生产均未验。本候选未提交、未合并、未上线。

### 相关 CRL

- root/CRL-20261221-001。

### 非保护范围

- 不涵盖完成／待审核维修、外部维修、其他房源待办、维修内容编辑、自动删除、完成、改期、费用、发票、新通知规则或真实通知投递、权限扩展、生产数据或部署。

## FR-057：订单详情只接受当前抽屉请求（MZ-184）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-18
- **状态：** active

### 业务保护规则

- 后台 `/orders` 详情抽屉只接受最后一次打开操作对应的详情、内部扣减和晚退收入读取结果；关闭 A 后打开 B 时，A 的旧响应即使晚到也不得把 B 的编号、房号或日期改回 A。
- 旧请求不得结束新请求的「加载中」状态。关闭再打开、同一订单关闭后重新打开都建立新的请求代次，前一代结果不得冒充当前结果。
- 正常依次打开不同订单仍显示各自详情；本保护只处理前端读取响应归属，不改变订单金额、扣减、到账、写入、接口、权限或后端数据。

### 跨层适用范围

- **客户端：** 订单列表页详情抽屉的打开、关闭、重开、详情内容和 loading 状态都由当前请求代次控制。
- **后端：** 无变化；继续提供既有订单详情、内部扣减、财务和审计只读接口。
- **一致性：** 当前可见订单由最后一次用户打开操作决定，不从响应完成顺序或相同订单 ID 推断请求仍有效。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 正常 A/B、B 先完成后旧 A 迟到、旧 A 先完成时 B 仍加载、同单关闭重开 | `frontend/src/app/orders/orderDetailsRequestOrdering.test.ts` | 实际 Next `/orders` 页面使用 `TEST-` 合成订单；核对确认码、房号、入住／退房，释放受控乱序请求并验证当前抽屉和 loading；外部请求、API 写入和页面错误均为 0 | sufficient | `npm run test --prefix frontend -- --run src/app/orders/orderDetailsRequestOrdering.test.ts --coverage.enabled=false` |

### 验证策略

- 使用本机 loopback、合成管理员会话和只读订单响应运行实际 Chromium 页面。专项在旧版必须因旧 A 覆盖当前 B 而失败，候选转绿后由默认 frontend 全套确认用例被现有 Fast／Full 前端命令发现；不得连接生产、读取真实订单或发出业务写请求。

### 最后验证

- **CRL：** root/CRL-20261218-006
- **Commit：** not committed
- **日期：** 2026-12-18；本地实际 Chromium 旧红／新绿、TypeScript、lint、406/406 frontend 全套和 96/96 production build 通过，固定 QA 独立候选验收待完成。

### 相关 CRL

- root/CRL-20261218-006。

### 非保护范围

- 不涵盖订单金额、扣减、到账、编辑／删除、权限、后端路由、数据库、真实账号、生产数据或部署；本地合成页通过不代表生产已验收。

## FR-056：维修记录读取失败不冒充正常空态（MZ-183）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-18
- **状态：** active

### 业务保护规则

- 后台 `/maintenance/records` 只有在维修记录 GET 成功返回可解析的空数组时才显示正常空态；503、JSON 解析失败、成功响应但载荷不是数组或其他非 401 读取失败必须显示「维修记录加载失败，请重试」，不得伪装成 `No data`。
- 正常记录继续显示原表格／窄屏卡片；失败时若页面已有上一次成功数据则保留并同时提示失败，首次失败且没有数据时不显示正常空态。
- 失败提示提供一次一笔的「重试」；重试保持失败发生时页面与筛选条件，列表、当前页和请求 offset 必须一致。重试成功后清除失败提示并显示实际记录或真正空态。401 仍走原登录跳转，不改权限含义。
- 切换筛选或分页取消旧请求时，正文读取阶段的 `AbortError` 继续视为正常取消；只有当前请求可更新数据、错误与 loading，旧请求不得补写失败提示、清掉新请求 loading 或覆盖新筛选结果。

### 跨层适用范围

- **客户端：** 维修记录页区分成功有数据、成功空数组、服务不可用和重试恢复；中止的旧请求不显示失败。
- **后端：** 无变化；继续返回既有维修记录列表、401 及 `maintenance_runtime_schema_not_ready` 503 合同。
- **一致性：** 页面以 HTTP 成功状态确认正常空态，不从「当前列表为 0」推断读取成功。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 记录、真空态、503、无效成功载荷、原页／筛选重试与取消所有权 | `frontend/src/app/maintenance/records/maintenanceRecordsFailureDisplay.test.ts` | 实际 Next 页面依次验证 200 记录、200 空数组、200 非数组、后页 503、同页同筛选重试、200 无效 JSON、已有数据保留及重试到真正空态；再在旧筛选正文读取中注入 AbortError并保持新筛选响应等待，证明旧取消不显示失败、不提前清 loading，新响应才完成当前结果；外部请求、API 写入和页面错误均为 0 | sufficient | `npm run test --prefix frontend -- --run src/app/maintenance/records/maintenanceRecordsFailureDisplay.test.ts --coverage.enabled=false` |

### 验证策略

- 使用本机 loopback、合成管理员会话和只读合成列表；专项在旧页因找不到失败提示而变红，候选转绿后由默认 frontend 全套确认用例被 Fast／Full 现有命令链发现。不得连接生产、点击 PDF／媒体或发出业务写请求。

### 最后验证

- **CRL：** root/CRL-20261218-005
- **Commit：** not committed
- **日期：** 2026-12-18；固定 QA 已独立通过首版 503、无效成功载荷、原筛选／页码重试与真空态范围，并对正文取消完成上一返工页面真实 1/1 失败、最新页面真实 1/1 通过。最新行为结论绑定完整四路径候选；真实传输取消、编辑保存后的静默刷新接管（P2）、真实后端／账号、窄屏和远端 CI 未验证。未提交、未上线。

### 相关 CRL

- root/CRL-20261218-005。

### 非保护范围

- 不涵盖后端 schema 就绪、401／权限、维修业务数据、详情编辑、PDF、媒体、财务、App 或生产可用性；本地合成响应不证明正式后端已恢复。

## FR-055：房源列表归档筛选只接受最新响应（MZ-182）

- **维护责任范围：** web
- **最后审查日期：** 2026-12-18
- **状态：** active

### 业务保护规则

- 后台 `/properties` 关闭「显示归档」后，只显示非归档房源；更早发出的「显示归档」读取即使更晚返回，也不得覆盖最新关闭筛选的结果。
- 正常打开仍显示归档房源，再次关闭仍隐藏归档房源；只控制前端读取响应的接收顺序，不改变归档状态、房源资料、接口参数、权限或任何写入。

### 跨层适用范围

- **客户端：** 房源列表页以最新一次筛选请求为准，忽略已过期的早期响应。
- **后端：** 无变化；继续按既有 `include_archived` 只读参数返回房源。
- **一致性：** 开关的当前状态与最后被页面接收的房源结果一致，不从响应到达顺序推断用户最新选择。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 最新筛选结果不被迟到旧响应覆盖 | `frontend/src/app/properties/propertiesArchivedDisplay.test.ts` | 实际 Next `/properties` 页面先验证关／开／关正常路径，再延迟旧开启响应并完成最新关闭响应；释放旧响应后仍隐藏 `TEST-ARCHIVED`，开关为关闭，且没有写请求或页面错误 | sufficient | `npm run test --prefix frontend -- --run src/app/properties/propertiesArchivedDisplay.test.ts --coverage.enabled=false` |

### 验证策略

- 使用本机 loopback 与全合成房源，实际 Chromium 页面验证请求乱序；不得连接生产、读取真实房源或发出写请求。专项旧版必须因迟到归档行重新出现而失败，候选通过后再由默认 frontend 全套确认该用例实际被发现。

### 最后验证

- **CRL：** root/CRL-20261218-004
- **Commit：** not committed
- **日期：** 2026-12-18；本地旧红、新绿、frontend 全套、TypeScript、lint 与 production build 通过，固定 QA 独立候选验收待完成。

### 相关 CRL

- root/CRL-20261218-004。

### 非保护范围

- 不涵盖归档／恢复写入、房源资料编辑、权限、后端筛选实现、数据库、官网或生产数据；本地合成页通过不代表生产已验收。

## FR-053：房东支付维修单正式已付发票（MZ-134）

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-11-30
- **状态：** active

### 业务保护规则

- 只有已审核关闭、登记为「房东支付」的维修单可由具备维修及发票权限的人员开票。租金扣除不触发开票；不会自动发送、收款或再次扣租。
- 同工单的重复请求或并发请求复用同一张已付发票；唯一且匹配的历史草稿可转正，不覆盖已开发票或手改描述。初次生成读取维修单英文，金额/GST 延续已确认的维修费用。
- 维修存档发票保持原编号、PAID 和零余额；可更正描述和收票资料，不允许改金额/GST 或恢复待付款。普通发票原规则不变。
- 从维修入口编辑，保存成功回同一张预览，失败保留编辑内容；维修列表回到原页码及筛选。继续支持原模板 PDF 下载，维修报告独立导出。

### 跨层适用范围

- **后端：** 三项开票权限、维修状态及支付类别、来源锁、草稿/历史发票、金额税额与付款记录。
- **客户端：** 维修列表入口、同源预览、原编辑器、PDF 和返回位置；发票中心原入口与普通发票不变。
- **一致性：** 同一发票的编号、描述和余额由后端返回，预览和 PDF 不另造发票。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 英文、维修金额、GST | `backend/scripts/tests/test_maintenance_invoice_draft.ts` | 金额、配件、GST、英文与墨尔本开票日期 | sufficient | `npm run test:maintenance-invoice-draft --prefix backend` |
| 付款状态、权限与锁 | `backend/scripts/tests/test_invoice_payment_state.ts` | 已付维修发票禁止恢复、普通发票保持原行为；源码核对路由权限、工单锁和复用位置，不代替数据库并发测试 | partial | `npm run test:invoice-payment-state --prefix backend` |
| 维修列表位置 | `frontend/src/lib/maintenanceInvoiceNavigation.test.ts` | 同页签分页和筛选存取、参数区分以及清理 | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceInvoiceNavigation.test.ts --coverage.enabled=false` |
| 真实接口和浏览器 | `backend/scripts/tests/test_maintenance_paid_invoice_pg.ts` | 隔离 PG 并发请求、历史草稿、角色拒绝、金额锁；Chromium 保存失败和重试、预览、PDF 实际下载、返回原页及发票中心 | not-wired | `cd backend && ./node_modules/.bin/ts-node --transpile-only scripts/tests/test_maintenance_paid_invoice_pg.ts`（仅限该测试校验通过的临时隔离库；浏览器另需本地前端） |

### 验证策略

- Fast/full 使用无数据库的固定检查；隔离 PostgreSQL 验证事务和权限，真实 Chrome 验证编辑、返回和 PDF。不要调用生产写入或用生产工单做开票测试。

### 最后验证

- **CRL：** root/CRL-20261130-002
- **Commit：** not committed
- **日期：** 2026-11-30；隔离数据库及浏览器专项见 CRL。

### 相关 CRL

- root/CRL-20261130-002；FR-010 约束原维修流程，FR-051 约束独立维修报告。

### 非保护范围

- 不涵盖历史无来源关联的手工开票去重、租金结算、移动端和维修照片合并导出；不代表生产已验收。

## FR-052：任务安排房源待办的同源详情与按需照片

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-11-30
- **状态：** active

### 业务保护规则

- 退房日待办三类卡片保持现有可分派范围、日期、状态、执行人和保存逻辑。已有资源查看权限的人员可看到「位置 · 具体事项」及照片数量。深清优先识别项目具体内容，不用「厨房」「浴室」替代问题意思；日用品保留品名和数量。
- 点击详情只走既有按资源授权的读取接口，绑定卡片的 source type 与 source ID。同房源的不同任务不得串用详情或照片；关闭旧请求或切换时迟到结果不得覆盖当前详情。
- 日用品只开放原有资源查看权限下的单条只读详情。存在的记录返回有限字段，不开放通用列表或写入；真正删除或缺失与通用 404、权限不足、读取失败分开提示。
- 所选日期的有效待办按原始提交时间从早到晚；旧记录缺提交时间时取创建时间，两者皆无则排最后。如实显示墨尔本当地时间，不因改派而变更。
- 列表不返回新照片链接、不发取图请求。打开详情后，以原记录的历史与当前字段按处理前、处理后及深清历史照片分组；私有媒体沿用现有认证代理和记录归属，未知格式或读图被拒绝不得改走公开直链。
- 没有上传与照片不可读需区分。该修改不触及单条维修 PDF、移动端、状态或分派写入。

### 跨层适用范围

- **后端：** 任务安排 GET 的来源摘要、按主角色的资源浏览权限及照片计数，不改变原分派投影。
- **客户端：** 任务安排三类房源待办卡片、只读弹窗、照片放大及错误状态。关闭后保留原分派选择。
- **一致性：** 图片从点击的原始资源读取，后台与客户端均不从同房号猜测记录归属。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 三类来源及权限 | `backend/scripts/tests/test_task_center_daily_projection.ts` | 维修/深清/日用品摘要和照片计数；分派员权限保留；老数据兼容；不暴露照片键 | sufficient | `npm run test:task-center-daily-projection --prefix backend` |
| SQL 与日用品详情只读边界 | `backend/scripts/tests/test_task_center_day_read_only.ts` | PostgreSQL 投影时间及升序、授权来源、Express 单条成功/缺失/无权/异常、不开放通用列表或写入；隔离适配器 | partial | `npm run test:task-center-day-read-only --prefix backend` |
| 分派保存边界 | `backend/scripts/tests/test_property_followup_materialization.ts` | 原记录锁定及有效性审查不变；不带详情扩展字段 | sufficient | `npm run test:property-followup-materialization --prefix backend` |
| 详情及照片请求模型 | `frontend/src/app/task-center/propertyFollowupDetail.test.ts` | 项目备注、维修字段与日用品、旧附件兼容、保留私有和深清作用域，无未授权回退 | sufficient | `npm run test --prefix frontend -- --run src/app/task-center/propertyFollowupDetail.test.ts --coverage.enabled=false` |
| 网页实点 | `frontend/scripts/task-center-followup-details-browser-qa.cjs` | 实际 Next 页面及合成 API，三类详情、照片放大、同房不同记录与迟到请求、403 和空照片，零写入 | not-wired | `npm run test:browser:task-center-followup-details --prefix frontend`（预装 Chromium，本地预览） |

### 验证策略

- 不写生产库或真实排班。先运行来源投影、既有分派和媒体权限回归，再用合成待办的真实 Chromium 页面核对。托管 Dev 的实际账号与媒体存储需独立验收。

### 最后验证

- **CRL：** root/CRL-20261130-001
- **Commit：** not committed
- **日期：** 2026-11-30；本地实际 Chromium 与隔离 PostgreSQL 16 的合成数据验证通过，详见 CRL。

### 相关 CRL

- root/CRL-20261130-001；FR-010 为既有维修鉴权与状态，FR-047/049 为深清数据与工作流；与 MZ-132 的 PDF 工作无关。

### 非保护范围

- 不更改手机、清洁订单同步、分派、维修 PDF、历史数据或角色权限；该 QA 使用合成媒体，不证明托管 R2 对象是否存在。

## FR-051：维修详情与单条 PDF 前后照片完整性（MZ-132）

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-11-29
- **状态：** active

### 业务保护规则

- 维修详情的照片预览保留完整私有命名空间引用，使用原有认证媒体接口和记录归属规则，不降级成 R2 直链；旧裸键及旧读法继续兼容。
- 单条维修导出按同一条记录读取 `photo_urls`、`completion_photo_urls`、`repair_photo_urls`。前后分组独立去重，等价的同存储对象不重复，但不合并前后两组。历史空字段不能隐藏另一字段的已有照片。
- 以持久化引用形成应有张数，再按实际读取结果验收。常规或超过六张的自动缩略图模式都不允许少张的 PDF 成功或上传；实际缺失、无效或打印解码失败明确失败，临时存储读取错误由现有队列有限重试。
- 页面与导出共用维修记录专用鉴权；图片存在同桶他单、其他任务或非维修私有路径时，在读取存储之前拒绝。新队列的持久物理执行时间对旧 worker 永不可到达，新 worker 用单独的逻辑到期时间判断。
- 新导出由服务器使用维修专属版本，不能按旧客户端模板版本复用旧排队或残缺成果。含私有照片的队列文件仅以密文入存储，经既有授权下载才能恢复 PDF；密钥轮换不复用旧密文。深清单条导出和月报照片走各自现行路径。

### 跨层适用范围

- **后端：** 按维修记录查询、私有命名空间绑定、图片字节验证、实际打印检查、队列重试与新任务版本。
- **客户端：** 维修记录网页详情、编辑时已有照片、缩略图和大图、网页 PDF 预览及下载。
- **一致性：** 同一已保存照片来源；网页不自行重判权限，导出只读取所选维修记录关联对象。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 私有引用与历史回退 | `frontend/src/lib/maintenanceFeedbackMedia.test.ts` | 保留命名空间，附认证请求，拒绝 403 后无直链回退，前后字段兼容 | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceFeedbackMedia.test.ts --coverage.enabled=false` |
| 单条维修 PDF 完整性 | `backend/scripts/tests/test_maintenance_record_pdf_photos.ts` | 实际 worker 和 Chromium 生成合成五张、七张 PDF；逐张验证已画入产物，自动缩略图缺图、坏图、异命名空间和空记录不上传；暂时不可用有限重试；深清旧路径冒烟 | not-wired | `cd backend && ./node_modules/.bin/ts-node --transpile-only scripts/tests/test_maintenance_record_pdf_photos.ts`（预装 Chromium） |
| 网页入口和下载 | `frontend/scripts/maintenance-record-photos-browser-qa.cjs` | 本地维修记录页面、五张合成照片认证请求及大图、领取实际 worker 产物并校对下载字节；使用 API 替身 | not-wired | `MZ132_WEB_QA_PDF=<synthetic-five.pdf> npm run test:browser:maintenance-record-photos --prefix frontend`（本机开发网页） |
| 既有记录授权 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 记录归属、访问边界 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 维修 PDF schema | `backend/scripts/tests/test_maintenance_workflow_schema_contract.ts` | 维修 PDF 路径不运行 schema DDL | sufficient | `npm run test:maintenance-workflow-schema --prefix backend` |

### 验证策略

- 用隔离的合成记录和图片执行；浏览器与 worker 使用不同替身层。将打印结果中的图像绘制操作、大小和分组顺序与清单相对照，不能只检查 status 或输入张数。
- 发布候选另验证同一环境的实际账号、数据库及私有对象存储读链路。生产 3102 不重跑、不补录、不写库，除非用户单独明确授权。

### 最后验证

- **CRL：** root/CRL-20261129-003
- **Commit：** not committed
- **日期：** 2026-11-30；本地合成 worker、实际网页大图和浏览器下载、后端授权下载、回滚范围见 CRL。

### 相关 CRL

- root/CRL-20261129-003；FR-010 继续约束维修完工投影和媒体授权，FR-044 是另外的月度照片报告。

### 非保护范围

- 不证明生产实物是否仍在存储、不恢复丢失原图；不改上传、权限、维修业务状态、历史记录或月报数据。

## FR-050：房源账单责任登记与代付模板历史保护

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-11-23
- **状态：** active

### 业务保护规则

- 房源账单目录按活动房源一行一房号展示七类费用，默认及搜索结果复用房源管理的区域顺位和自然房号比较；区域只作排序元数据，不新增展示或越权范围。Account Number 搜索只在服务端授权范围匹配，列表响应、网址和日志不返回账号。
- 独立 `property_bill_configurations` 只登记房源/类别付款方；房东自付、待确认或不适用不得暂停、删除、覆盖原代付模板或修改已付/未付账单。公司代付资料继续来自同房源同类别的全部原模板，多模板不自动选择，已暂停和非当月模板仍可核实查看。
- 新入口的单模板停用只阻止缺失账期继续生成或虚拟化，已经生成的过去/当前/未来已付和未付账单保持可见可操作；不得调用会清理账单的旧 pause/delete 或房源级批量同步。恢复启用必须在单模板锁和精确绑定校验后按墨尔本当前月计算下一个原周期，只接受 1..24 的整数周期，不回填停用期间账期、不改同类别其他模板或历史。
- 单模板删除在无法用不可变证据证明从未关联账单/历史/其他消费者时失败关闭；当前零行、模板创建日期或旧 pause 清空后的状态都不是证明。所有已知快照创建、确认、付讫/取消付讫及引用写入与停用/恢复/删除使用同一模板级事务锁，跨房源、跨类别和无权限请求拒绝。
- `other_bill_name` 是 `recurring_payments` 的可空显示字段，只供房源账单“其他账单”列表和专用名称接口；不得代替 `category_detail`、vendor、account、note，也不得进入分类、去重、生成、快照、支付或报表。专用更新只写该列；通用模板 PATCH 不负责仅名称保存。
- 其他账单维持固定行高：首项显示可信名称及该模板状态，额外项通过可键盘操作的 `+N` 浮层查看，旧缺名明确显示“未命名”；类别级付款方登记独立提示，不复制成每份模板的状态。历史读取只接受当前房源/类别请求的响应，切换分类后旧响应不得覆盖新详情。
- 原模板查看、新增、编辑、旧兼容直达链接及既有权限继续沿用；新增房源账单入口不改变代付生成、待处理、日历、已付、月度汇总、账单确认或付款语义。

### 跨层检查

- **Backend：** 列表脱敏与搜索权限、精确房源/类别/模板绑定、空值和旧 schema 降级、模板锁、状态转换、周期边界、已有历史保留及删除失败关闭。
- **Client：** 四个正常 Tab、共享顶部/五卡、列表列序和排序、固定行高、模板操作可见性/确认、独立付款方保存、名称专用请求、历史请求时序及提交后原分类刷新。
- **入口：** 正常房源账单目录与详情、服务端搜索结果、原模板查看/新增/编辑、`?view=templates` 旧兼容入口和详情重入。
- **一致性：** 客户端不推导模板权限或关联状态；服务端返回的原模板、付款方登记和历史来源保持独立。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 目录、搜索、来源隔离及 schema 降级 | `backend/scripts/tests/test_property_bill_configurations.ts` | 实际路由配合内存数据库适配器：权限、房号/账号搜索、列表脱敏、全部模板、登记只写独立表、历史关联、缺表/缺列失败或降级、区域及自然房号顺序 | sufficient | `npm run test:mz128-property-bills --prefix backend`（check:fast / check:backend / check:full） |
| 停用、恢复、生成与删除保护 | `backend/scripts/tests/test_property_bill_configurations.ts` | 过去已付、当前未付、周期外未来未付、未来已付保留；暂停不补缺失期、恢复周期及墨尔本跨月、无效周期失败关闭、同模板锁、跨绑定/权限、并发创建与删除 | sufficient | `npm run test:mz128-property-bills --prefix backend`（check:fast / check:backend / check:full） |
| 名称专用更新与财务快照不变 | `backend/scripts/tests/test_property_bill_configurations.ts` | 专用 `{name}` 请求只更新 `other_bill_name`，不走通用 PATCH；既有自定义金额/日期、周期外未付、已付历史、模板业务字段、后续生成/分类保持不变 | sufficient | `npm run test:mz128-property-bills --prefix backend`（check:fast / check:backend / check:full） |
| Web 接线与请求时序 | `backend/scripts/tests/test_property_bill_configurations.ts` | 页面源码合同覆盖四 Tab、旧直达、短搜索、列序/固定行高、模板确认、名称专用端点、类别登记入口、历史请求令牌与加载期禁切换；实际 DOM/登录角色另需浏览器验证 | partial | `npm run test:mz128-property-bills --prefix backend`（check:fast / check:backend / check:full） |

### 验证策略

- 关键契约仅使用合成数据、内存数据库适配器和禁外连环境，不连接 Preview、Neon 或生产，不执行迁移、模板动作、支付、通知或后台任务。发布候选另跑 Root `check:full`、Feature Registry/CRL 审计和独立代码审查。
- 已登录真实 UI、真实多模板/历史样本和生产数据仍需单独只读验收；局部源码合同和合成路由测试不代替这些证据。

### 最后验证

- **CRL：** root/CRL-20261120-002
- **Commit：** not committed
- **日期：** 2026-11-23；合成路由/并发/财务快照/页面接线回归已接入 Root 质量门，最终完整门与独立候选审查记录在 CRL；生产、真实业务写入及设备验证未运行。

### 相关 CRL

- root/CRL-20261120-002；FR-019 保留原房源代付模板、账单与月度工作台既有行为。

### 非保护范围

- 不证明生产 schema 已迁移、真实模板已停用/恢复/删除或名称已保存；不修改旧 pause/delete 和房源级模板同步规则，不覆盖房东月报实际金额、外部仓库写入、托管部署或真实登录角色验收。

## FR-049：深清真实执行人、待审核、管理员核价与照片一致性

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-11-12
- **状态：** active

### 业务保护规则

- 派工使用真实用户 ID；按用户最新确认，深清可选择全部真实用户但排除任含 customer_service 角色者（含多角色），不得继续沿用普通任务排除财务的规则。此例外只作用于深清，混合批次中的普通任务仍按原资格校验；不自动撤销历史派工，不虚构停用字段或服务账号。姓名仅显示，不代替身份。移动端原已完工反馈入口显式选择实际人员，返回名单包含本人时才可默认，代提交可改选，不扩大原管理代录角色。
- 派工和执行无需金额；固定价无需工时，原可选时间/耗材历史保留。提交完工进入 pending_review，不乐观变 done、不生成费用、更不进入人员结算。
- 仅实际 admin 审核，通用权限不能替代。核定整单金额或分项之和，二者互斥；未填不同于 0；合计已含耗材，不再次加费；既有扣款/GST选项保留。
- 源记录、任务投影、审核金额、费用、审计与幂等回执应在同一事务；相同请求可重放、冲突请求拒绝，人工覆盖费用不得悄悄被改写。
- 普通编辑、任务中心、通用任务动作、旧审核和反馈项目入口不能绕过管理员审核；历史记录不因普通文字/照片编辑重算或回填账目。
- 编辑面板通过现有合法工作流动作处理派工、提交待审和 admin 审核，不提供任意状态跳转；成功回执与刷新应同步列表和已打开详情/编辑状态、执行人显示，同时保留未保存表单草稿。提交人员与实际执行人不得混同；历史姓名不等于已关联真实用户。
- 提交人显示优先保留原始提交姓名，其次只读解析经 users.id 核实的创建账号；缺失显示“未记录”，不得以执行人、审核人或未核验文本替代。解析显示不回填源字段；普通编辑未主动改变提交人时完全省略该字段，保留原 null、空值和历史字符串。派工、完工、审核、刷新不改变最初提交者，审核者仍由独立 reviewed_by 记录。
- 深清是独立任务类型，不展示退房/入住标题、时间、周转或入住指南区块；即使错误携带这些字段也不能混入深清界面。新增照片刷新和领域缓存状态逻辑必须按深清来源限定，不重置普通任务未保存输入，不改变退房/入住/入住中/检查/维修既有展示与执行规则。深清测试和预览使用独立纯深清数据，不继承普通清洁夹具。
- 公开深清分享/提交保留原令牌与证据提交权限，不得核定或覆盖审核价格；原客户端同值回传兼容、实际越权变更明确拒绝。公开完工仅待审核。
- 能力按接收者从后台读取，事件不广播操作者专属动作。前/后照片明确分隔，展示附件按精确引用去重不删原存储；未关联草稿在业务确认前保留本地证据。
- 深清执行界面允许补充清洁前照片，与必需的清洁后照片在提交待审核时同事务保存；保留原 complete 执行人和状态授权，不新增即时保存或审核后编辑权。前图可选、旧客户端省略兼容，已有原图只追加去重不覆盖；前后草稿按来源/任务/人员/阶段隔离，上传未关联不能视作保存成功，失败或未知结果不能清理证据。
- 独立深清已关联照片读取使用数据库验证的精确工作任务/深清来源/房源，当前执行人和真正 admin 可看图，不依赖旧退房/入住来源；同时保留原来源任务与反馈的完整既有授权，不能因增加正确上下文而缩减旧合法访问，也不能仅凭 write/泛管理角色放行。不开放未关联、错任务/来源/房源；曾被派工本身不保留权限，另有原合法历史权限者仍按原规则。网页执行补图使用既有认证上传通道，普通新增/编辑/分享仍保留原权限和路径；未关联图只作本地预览。
- 新未派工和旧待审记录无真实任务投影时，真实数据库 admin 可凭精确深清记录 ID 与当前已绑定的唯一图片只读查看；不造任务、不补数据、不授普通人新权限。有错误任务 ID 不得降级记录路径，错记录、未关联、跨来源冲突仍拒绝；原来源合法权限不变。
- 审价明细保存在既有私有 audit_logs，不进入执行人可见的任务事件；非财务现场完成响应及回执重放不返回金额、分项、扣款或审核备注，保持原财务隔离及已有财务角色授权。

### 跨层检查

- **Backend：** 真实 ID / 角色、列表与单条 DTO、工作任务及反馈路径、价格空值/零/小数、来源锁、原子费用、回执、历史兼容、零运行时 DDL。
- **Client：** 页面实际动作、禁用/错误提示、单据模式/合计、原始/完工照片、提交后权威刷新、未保存草稿。
- **入口：** 深清网页列表/详情，移动任务列表/通知或直接详情、缓存重入，普通反馈与检查批量队列的已完成记录。
- **入口：** 深清网页列表/详情，移动任务列表/通知或直接详情、缓存重入，普通反馈与检查批量队列的已完成记录，公开深清分享/上传旁路。
- **一致性：** 不从姓名、前端角色或事件操作者推导接收者权限；所有完工入口最终待 admin 审核。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 领域核价、角色、真实路由与回执 | `backend/scripts/tests/test_deep_cleaning_workflow.ts` | total/items/null/0、admin与旧token、客服排除/其他真实用户可选、GET深清能力、不污染维修、待审核/失败回滚、事件无actor能力；SQL由合成适配器替换 | partial | `npm run check:deep-cleaning-workflow --prefix backend`（check:fast / check:backend） |
| 实际SQL、旧入口与财务隔离 | `backend/scripts/tests/test_deep_cleaning_workflow_pg.ts` | 新临时PG真实路由、财务等非客服用户派工/执行但无审核权、混合批次与未知来源保护、并发/失败回滚、人工费用、降权回执、Date/text[]、旧待审补人、来源与恢复归属、公开token及同值/改值、批次审计失败零残留、应用连接DDL拒绝 | not-wired | `npm run check:deep-cleaning-workflow-pg --prefix backend`（仅显式隔离本机PG验证） |
| 原列表只读及历史边界 | `backend/scripts/tests/test_deep_cleaning_list_filters.ts` | 实际GET处理器、筛选/分页/NULL、缺schema失败、禁止DDL | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 独立深清已关联照片精确鉴权 | `backend/scripts/tests/test_property_feedback_r2_media_routes.ts` | 实际媒体handler的合成数据库/对象：当前执行人及admin、前后原引用、错任务/来源/房源、未关联、前执行人及无关人员拒绝，其他来源回归；不是生产媒体验收 | partial | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 网页能力与两种价格合同 | `frontend/src/lib/deepCleaningWorkflow.test.ts` | 服务端能力、整单/分项、零与未填、旧支付/GST选项 | partial | `npm run test --prefix frontend`（check:fast / check:frontend） |
| 非破坏式材料展示 | `frontend/src/lib/deepCleaningRecordDisplay.test.ts` | 精确引用去重、前后原引用和未知金额保留 | partial | `npm run test --prefix frontend`（check:fast / check:frontend） |
| 公开证据提交不核价 | `frontend/src/lib/deepCleaningPublicShare.test.ts` | 普通保存无状态/费用、明确完工只待审核、已批不重开、无公开人员名录 | sufficient | `npm run test --prefix frontend`（check:fast / check:frontend） |
| 移动待审核及前后照片 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 纯深清与污染字段隔离、普通退住展示和未保存草稿不变、正式提交、失败重试、照片分隔、待审核动作、草稿关联边界 | partial | paired mobile `npm run test -- --runInBand TaskDetailScreen` |
| 缓存与执行动作 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | 同源事件/缓存、后台能力优先，不把待审核写done；非深清错误携带或仅更新深清字段不改变原来源状态 | partial | paired mobile `npm run test -- --runInBand workTasksStore` |
| 已完成反馈、人员和恢复批次 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 实际人员/稳定ID持久、原子重试、显式补选保留照片和进度、owner/source证明、换号与未知归属阻断、ACK丢失核对 | sufficient | paired mobile `npm run check:ci` |
| 人工恢复入口与旧项目防误提交 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 用户补选确认、服务端资格拒绝、恢复原批次，不放弃重建；配套FeedbackForm测试保护无caller旧项目分支不把单项变整单 | partial | paired mobile `npm run check:ci` |

### 验证策略

- 单元及路由适配器测试在清空环境、前置禁外连条件下执行。真实 SQL 另用全新临时本机 PostgreSQL，写前验证实例身份；不运行生产/Preview迁移。
- Web 实际页面使用内存 fixture API，不登录生产。完整 Root/Mobile 门、独立审查和真实设备证据分开记录。
- 映射 partial 仍不代表设备或全部历史数据受保护。真实本机SQL和配对Mobile全量门已完成；完全无owner/source证据的旧批次保留阻断，不称自动迁移成功。

### 最后验证

- **CRL：** root/CRL-20261112-001、mobile/CRL-20261112-001
- **Commit：** not committed
- **日期：** 2026-11-12；Root backend/Frontend完整门、真实本机PG、Mobile check:ci（88 suites / 936 tests）通过；最终fast与完整快照独立复核见配对CRL。生产/设备未验证。

### 相关 CRL

- root/CRL-20261112-001、mobile/CRL-20261112-001；FR-047 保留深清原始读取，FR-046 保留反馈锁和角色边界，FR-010 保留私有照片鉴权。

### 非保护范围

- 人员结算、历史费用回填、对象恢复或删除、共享鉴权/上传队列重构、生产数据写入、发布/OTA、真实设备和对象存在性不属于本地代码证明。

## FR-048：入住中完成照片关联、多浴室与正式完成保护

- **维护责任范围：** backend completion photo save / formal self-complete and paired mobile completion draft
- **最后审查日期：** 2026-11-10
- **状态：** active

### 业务保护规则

- 入住中下水口至少一张，允许多个浴室分别拍照；例外由行锁内服务端task_type决定，不接受客户端自行声明。其他区域与任务类型规则不擅改。
- 文件上传不等于业务关联；未关联草稿保留本地预览与远端上传身份，缺少本地预览明确提示，不能绕过私有图片403。已确认保存或当前同任务/同区域读取确认的照片仍使用认证远端预览。
- 照片保存写record_completion_photos非终态动作；正式完成仍由self-complete转换状态。旧complete_cleaning审计仅在精确照片route、step及前后状态不变时兼容，不删除审计。
- 真实完成、未知来源审计、取消、陌生人及跨任务请求继续拒绝。照片、审计与回执必须同一事务；幂等重放不能重复改写照片。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 任务类型数量与非终态保存 | `backend/scripts/tests/test_mz114_completion_contract.ts` | 多浴室、其他区域/任务上限不变、行锁/权限/回执及真实完成边界 | sufficient | `npm run test:mz114-completion-contract --prefix backend`（check:fast / check:backend） |
| 旧误记与真实终态 | `backend/scripts/tests/test_cleaning_task_transition_guard.ts` | 已知照片保存恢复、未知/真实完成、既有检查/挂钥匙保护 | sufficient | `npm run test:cleaning-task-transition-guard --prefix backend`（check:backend） |
| 真实接口SQL事务 | `backend/scripts/tests/test_mz114_stayover_completion_pg.ts` | 多张保存再完成、精确旧审计、403/400/409、幂等与回滚 | not-wired | `npm run test:mz114-stayover:pg --prefix backend`（仅全新已核验本机PG及测试显式安全变量） |
| 未关联本地预览与缺失文件 | `mz-cleaning-app-frontend/src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` | 失败重进、多张、已确认切远端、缺失本地不访问私有对象 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand CleaningSelfCompleteScreen` |

### 验证策略

- 默认契约在空数据库配置、外网禁用条件下运行。PG测试只允许新建临时目录、随机本机端口和独立合成数据库，写前验证实例身份；不访问生产。
- 配套Mobile全量门、Root完整backend门、独立审查及CRL审计分别记录，局部通过不能代替全量或真机证据。

### 最后验证

- **CRL：** root/CRL-20261110-004、mobile/CRL-20261110-001
- **Commit：** not committed
- **日期：** 2026-11-10；定向契约、真实本机PostgreSQL接口、完整后端门及配套Mobile禁网全量门通过，最终源代码审查无未解决P0/P1/P2；真实设备和发布未验证，详见CRL。

### 相关 CRL

- root/CRL-20261110-004、mobile/CRL-20261110-001。

### 非保护范围

- 不修改其他区域业务上限、不扩展媒体权限、不回填生产数据或恢复对象；真机、相机、硬件弱网与发布需独立验证。

## FR-047：网页深度清洁反馈显示与只读查询一致性

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-11-10
- **状态：** active

### 业务保护规则

- 移动反馈区域不遮盖真实问题；历史网页项目描述独立保留，提交人不冒充清洁执行人，未知金额/时长不冒充零。
- 记录日期采用完成日期优先、发生日期回退；墨尔本时区显示与筛选日界限一致。区域精确匹配，不能误匹配自由文本；最新提交顺序含确定性 ID 次序，筛选先于分页。
- 深清 GET 零 DDL，配置数据库不可用或 schema 不足必须明确失败，不回退虚假空成功。
- 扩展名缺失、裸 key、历史 HTTP/HEIC 和当前 namespace R2 照片沿用认证代理；错误 namespace、遍历、权限不足、关联歧义和离线任务冲突拒绝。私有照片失败不回退公开地址；原 HTTP 非图片链接不附加授权头。
- 详情和编辑读取照片；编辑材料 URL 保持原存储引用，不持久化 blob URL。关闭/切换取消旧请求、释放 blob；图片错误可重试，旧响应不覆盖新引用。列表 HTTP 错误明确显示并可重试，筛选/分页取消旧请求。

### 跨层检查

- **Backend：** 真实路由处理器的隔离适配器、参数化 SQL、NULL/历史记录、日界限、权限及失败状态。
- **Client：** 详情/编辑材料、摘要、人员事实、日期、筛选、分页、加载失败、关闭/重入。
- **入口：** 深清列表与详情/编辑抽屉；分享页和 PDF 不在范围。
- **一致性：** 不从区域、作者显示名或图片路径推导权限，保留既有后台动作门。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 列表筛选、排序与零写失败关闭 | `backend/scripts/tests/test_deep_cleaning_list_filters.ts` | 实际 GET、SQL 参数、墨尔本日界限、NULL/旧数据、分页、缺 schema/连接失败与旧参数兼容 | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| R2 当前 namespace 与关联权限 | `backend/scripts/tests/test_property_feedback_r2_media_routes.ts` | 实际媒体路由、合法历史引用、错误 namespace/遍历/查询参数、拒绝角色、歧义和离线冲突 | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 显示/时间/媒体请求与页面接线 | `frontend/src/lib/deepCleaningRecordDisplay.test.ts` | 新旧内容、零/缺失、墨尔本冬夏时间、历史类型、认证和失败、详情/编辑原引用 | sufficient | `npm run test --prefix frontend`（check:fast / check:frontend） |
| 图片生命周期 | `frontend/src/components/DeepCleaningMedia.test.ts` | 组件 hook harness：取消、卸载、旧响应、401/403/404、解码失败、重试和原 HTTP 文件链接 | partial | `npm run test --prefix frontend`（check:fast / check:frontend）；真实 DOM lightbox 用 CUA 补充 |

### 验证策略

- 单测合成记录和隔离适配器，不连接真实数据库或对象存储；仅使用 localhost 样例 API 进行真实 Next 页面 CUA。后端 SQL 另有显式 READ ONLY 精确筛选检查，不声称已覆盖全量生产接口。
- 完整生产发布需要独立发布门禁、授权与真实角色回归。本地构建/图片样例不证明生产照片全集或编辑写入链路。

### 最后验证

- **CRL：** root/CRL-20261110-003
- **Commit：** not committed
- **日期：** 2026-11-10；本地 focused 路由/媒体/显示/组件测试通过，最终 lint/build/浏览器与审计证据见 CRL；生产/device 未运行。

### 相关 CRL

- root/CRL-20261110-003；FR-046 保留移动端房源历史与业务锁，FR-010 保留既有媒体授权。

### 非保护范围

- 无生产数据修改、schema 迁移、费用回填、权限扩展、手机发布、Share/PDF 页面或私有视频权限改动。

## FR-046：房源反馈历史、费用隔离与不可逆业务锁

- **维护责任范围：** backend / mobile
- **最后审查日期：** 2026-11-07
- **状态：** active

### 业务保护规则

- 问题反馈历史以当前授权清洁任务所关联的同一房源为边界；显式 `history_scope=property` 才解除原反馈 source_task_id 筛选，覆盖其他作者、其他日期、NULL 和过期投影来源。默认精确来源接口和全局媒体授权保持原边界。
- 当前任务、房源及参与权限由服务端验证，历史照片只开放唯一精确关联的问题照片；财务凭证、外部维修、工作记录、日终、行李及歧义来源不得借此获得访问。
- 创建人仅在尚未派工、完成或产生费用时修改或删除原反馈；管理员、客服、线下经理删除他人记录也受同一业务锁。创建人缺失时不以显示姓名认领；客服不因删除权限获得他人编辑权限。既有管理更正和维修执行人的完成证据权限独立保留。
- 已有派工/完工历史、工作任务及公司/房源费用关联（含零额、作废和人工费用）都参与锁定；普通内容修改、类别移动、CRUD/库存删除不能绕过。源行先锁，再写工作任务或关联费用；清除当前字段前同步保存最小锁证据，删除后不能重新派工或补生费用。
- 现场角色的反馈 DTO 只返回问题内容、照片、状态和能力，不返回金额、费用/发票说明或任意嵌套财务字段；不声称识别自由文本或照片像素中的金额。
- 状态筛选先于分页；待复核独立于已解决，取消/已删不进正常历史；稳定时间、类型、ID 排序和 offset 翻页不允许已解决记录挤掉旧未解决记录。

### 跨层检查

- **Backend：** 当前任务授权、三类历史数据、能力/锁、DTO、媒体冲突、状态组、分页、事务顺序和历史费用。
- **Client：** mobile/CRL-20261107-001 覆盖历史组、服务端能力、分页、照片上下文及修改后刷新。
- **入口：** 问题反馈页历史；非 property-mode 旧入口保留精确 source 规则。
- **一致性：** 客户端不依据作者姓名、金额空值或当前状态推导修改/删除权限。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 角色、费用、历史锁与同表写入口 | `backend/scripts/tests/test_property_feedback_history_policy.ts` | 三类角色/状态矩阵、永久审计锁、费用关联 SQL、CRUD/库存/工作任务源锁接线 | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 真实路由处理器历史和操作 | `backend/scripts/tests/test_property_feedback_history_routes.ts` | 隔离适配器执行 GET/PATCH/DELETE/move，三类跨任务成功操作、拒绝矩阵、费用脱敏、180 条稳定分页 | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 历史照片最小权限 | `backend/scripts/tests/test_property_feedback_history_media.ts` | 当前任务/同房源、NULL/过期来源、财务与跨来源拒绝 | sufficient | `npm run test:property-feedback-history --prefix backend`（check:fast / check:backend） |
| 真 PostgreSQL 证据和并发 | `backend/scripts/tests/test_property_feedback_history_pg.ts` | 18 费用关联、36 历史费用审计、三类持久锁收据、12 派工/费用/删除并发顺序、18 旧引用覆盖/删除竞态、既有孤儿费用纠正 | not-wired | `MZ084_TEST_PG_EPHEMERAL=1 MZ084_TEST_PG_SOCKET=/tmp/mz084-pg-<fresh>/socket node -r ts-node/register/transpile-only scripts/tests/test_property_feedback_history_pg.ts`（仅全新本地 socket 集群手动执行） |

### 验证策略

- 默认测试仅合成 fixtures、真实 handler + mock、静态路由契约，DATABASE_URL 为空；真实 PG 测试须显式全新 /tmp 集群，关闭 TCP，生成独立 schema 并清理/停服。
- 配套 backend build/no-emit、既有媒体/维修工作流/费用/分派回归、ledger 和 registry audit。完整发布门和真机验证独立记录，不用局部测试代替。

### 最后验证

- **CRL：** root/CRL-20261107-001
- **Commit：** not committed
- **日期：** 2026-11-07；本地 focused、backend build/no-emit 和隔离 PG 通过；发布、生产与真机未执行。

### 相关 CRL

- root/CRL-20261107-001、mobile/CRL-20261107-001；FR-010 保留完成证据和专用更正边界。

### 非保护范围

- 不回填生产数据，不新增 schema，不自动识别照片或自由文本金额；offset 翻页期间新增数据可能改变后续页位置，客户端按 ID 去重；实际设备与生产部署另行验证。

## FR-045：房东月报取消订单完全排除

- **维护责任范围：** backend finance owner-statement projections / web owner monthly statement
- **最后审查日期：** 2026-11-04
- **状态：** active

### 业务保护规则

- 房东月报不是公司取消收入报表。订单状态只要是 `canceled` / `cancelled`（大小写兼容），无论金额为零或非零、`count_in_income` 为真或假，都不得进入房东月报订单明细、月报日历、租金收入、住晚数、入住率、日均价、管理费自动计算基数、结转或应付房东金额。
- `cancellation_pending` 是取消处理中而非取消终态，必须继续作为有效订单进入月报；取消状态判断只能精确匹配 `canceled` / `cancelled`，不得用包含 `cancel` 的模糊匹配扩大排除范围。
- 正常非取消的 $0 订单仍是有效入住记录，必须保留在明细和日历中并计算住晚；取消后恢复为有效非取消状态的订单重新按正常规则进入月报。
- 后端 `/finance/rent-segments`、`/finance/rent-income-by-property`、`/finance/property-revenue` 和未来管理费自动计算共用显式房东月报筛选；前端预览、公共打印/PDF、房源营收汇总与月报结转计算使用同一规则。跨月取消订单在每个相交月份都必须排除。
- 精确终态判断只用于房东月报专用分段；共享 `computeMonthSegmentsForOrders` 及公司报告调用链必须保持本修复前语义，不能因房东修复新增、删除或改算公司管理费、清洁费或其他公司收入。
- `cancel_fee` 交易继续由公司收入链处理，不得作为房源“其他收入”回流房东月报。本规则只改变报告取数，不删除订单、不批量改 `count_in_income`、不重写既有结算快照或生产账。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 后端房东月报分段与财务入口一致性 | `backend/scripts/tests/test_owner_monthly_statement_orders.ts` | 零/非零取消、勾选/未勾选计入收入、`cancellation_pending` 保留、正常 $0、正常非零、跨月取消、取消后恢复、共享公司分段及公司报告金额保持基线，以及月报分段、房源汇总、批量租金和管理费入口接线 | sufficient | `npm run test:owner-monthly-statement --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| Web 预览/PDF/汇总/结转口径 | `frontend/src/lib/ownerMonthlyStatementOrders.test.ts` | 取消终态不进入明细、住晚、入住率、ADR、租金、管理费基数和应付；`cancellation_pending` 仍进入；公司取消费不成为房源其他收入；正常 $0 与恢复订单保留 | sufficient | `npm run test --prefix frontend -- --run src/lib/ownerMonthlyStatementOrders.test.ts --coverage.enabled=false`（由前端全量测试执行） |

### 验证策略

- 只使用纯函数、合成 fixtures、源码路由契约、no-emit TypeScript、前端全量 Vitest/lint/production build 与 ledger/registry audit；所有数据库连接环境变量清空，不启动服务、不调用 API、不写生产或共享数据库。
- 部署后需用授权的非生产账号核对同一月份的汇总、展开分段、月报预览和 PDF 数字一致；本地源码验证不等同生产已修复。

### 最后验证

- **CRL：** root/CRL-20261104-002
- **Commit：** not committed
- **日期：** 2026-11-04；post-MZ-103 Dev 基线候选 focused/backend aggregate/frontend 59 files / 320 tests/lint/build/ledger/registry 验证通过，仓库级 frontend no-emit 仍仅有两个未改动的既有测试类型错误；未提交、推送、部署或执行生产数据/账务操作。

### 相关 CRL

- root/CRL-20261104-002：MZ-102 房东月报取消订单完全排除。

### 非保护范围

- 公司收入报告中取消费镜像，以及取消订单错误派生的公司清洁费/管理费属于独立公司账修复；当前已知 `companyRevenueReport.ts` 的通用分段与 `activeOrder()` 仍允许 `count_in_income=true` 的取消单派生费用，本 FR 不修改或回填该公司账链。
- 不包含生产历史数据更正、已结算快照重写、数据库迁移、部署、真实 PDF/账号验收或公司账补记。


## FR-044：月度维修照片报告兼容私有媒体键并保持房源关联边界

- **维护责任范围：** backend monthly statement photo pack / web finance export diagnostics
- **最后审查日期：** 2026-11-04
- **状态：** active

### 业务保护规则

- 房源营收的维修/深清照片报告必须处理已选房源、已选月份记录中持久化的无扩展名 `cleaning/media/...` 私有对象键；读取仅发生在后端，并且键必须来自当前已匹配记录的照片字段且通过安全键校验。不得通过扩大公开 `/r2-image` allowlist、返回 R2 直链或接受路径穿越来实现。
- 维修前照片使用 `photo_urls`；维修后照片合并 `completion_photo_urls` 与历史 `repair_photo_urls` 并按原始引用去重。旧 `maintenance/`、`deep-cleaning/`、`deep-cleaning-upload/` 私有键和既有 HTTP(S) 图片链接继续兼容。
- 部分照片失败时继续生成其余照片并记录脱敏失败样本；全部失败时保持 `PHOTO_PACK_RENDER_EMPTY`。R2 对象不存在、存储不可用、外链超时/内容类型错误、图片损坏、非法键和未关联引用必须可区分，日志和 job 错误不得包含原始私有键或敏感 URL。
- 照片统计、硬上限计划数与最终嵌入数必须使用同一套前后照片合并规则，不能出现页面统计有图而 worker 前置计划为零。服务端直接取字节并以内嵌 data URL 渲染，浏览器 CORS 不参与照片抓取链。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 私有键、安全关联、兼容/去重、部分/全部失败 | `backend/scripts/tests/test_monthly_statement_photo_pack.ts` | 脱敏 2 条/4 图、无扩展名键、旧键/外链/代理混合、completion-only、重复引用、缺图/损坏/存储不可用/超时、非法与未关联拒绝；默认无浏览器 | sufficient | `DATABASE_URL='' R2_ENDPOINT='' R2_ACCESS_KEY_ID='' R2_SECRET_ACCESS_KEY='' R2_BUCKET='' PDF_JOBS_MODE=disabled npm run test:monthly-statement-photo-pack --prefix backend` |
| 真实 PDF 页面 | `backend/scripts/tests/test_monthly_statement_photo_pack.ts` | 显式本地 Chromium 渲染 2 页 PDF，核对 2 条记录、4 图、Before/After 与页面布局；不接入未安装浏览器的快速 CI | sufficient | 同上环境，另加 `MZ103_PDF_OUTPUT=/tmp/mz103-photo-pack-test.pdf npm run test:monthly-statement-photo-pack:pdf --prefix backend` |
| Web 错误分类 | `frontend/src/lib/statementPhotoPackJobs.test.ts` | API base、R2 不可用/对象不存在、损坏图和未关联引用分别显示准确中文提示 | sufficient | `npm run test --prefix frontend -- --run src/lib/statementPhotoPackJobs.test.ts --coverage.enabled=false --cache=false` |

### 验证策略

- 使用合成图片字节和脱敏房源记录结构在断开数据库/R2、关闭 PDF job 的本地环境运行；默认 CI 测试不得依赖 Chromium，显式本地 PDF 命令核对页数、记录分组、Before/After 和嵌入图片数。
- 运行后端 TypeScript/隔离构建、Web 定向测试/lint/production build、照片/PDF/R2 相关既有回归、Root 聚合质量门、Feature Registry 与 CRL 审计。不得调用生产导出 API、创建或重放 `pdf_jobs`、上传测试 PDF 或写生产数据。

### 最后验证

- **CRL：** root/CRL-20261104-001
- **Commit：** local MZ-103 commit created；final SHA recorded in the handoff
- **日期：** 2026-11-04；定向合成回归、显式 2 页/4 图离线 PDF 目检、backend aggregate、Web full suite 与独立复审通过（GO，P0/P1/P2/P3=0）；Root/Mobile 配对 aggregate 受当前 checkout 布局/版本不匹配阻断。

### 相关 CRL

- root/CRL-20261104-001；FR-010 的维修反馈认证读取边界保持不变。

### 非保护范围

- 不包含生产重导、`pdf_jobs` 重放、数据库/媒体记录修正、公开媒体权限扩大、部署、生产真实 PDF 验收或 Mobile 变更。

## FR-043：仅改密码入住执行任务参与本人混合排序

- **维护责任范围：** backend MZ App mixed reorder / paired Mobile task ordering
- **最后审查日期：** 2026-11-02
- **状态：** active

### 业务保护规则

- `checkin_clean + password_only` 继续使用通用执行人语义，但当前 `assignee_id` 必须能把本人仍在办的仅改密码任务与清洁、检查和线下任务一起保存为同一全局顺序；Root 使用独立 `executor` 排序项，不能把它伪装成清洁或普通检查任务。
- executor 排序只允许请求用户本人、准确业务日、`execution_state=active` 且未终态的 `password_only` 入住 source，并只写既有 `sort_index_inspector`。投影只在当前用户等于持久 source `assignee_id` 时下发 `executor_reorderable=true`；legacy inspector fallback 或 manual action grant 保留既有查看/执行能力但不取得排序权。他人任务、普通挂钥匙/检查、跨日、完成/取消/历史/被替代记录或请求期间已改派/终态的 source 必须 fail-closed；管理角色不能凭全量查看权限绕过本人归属。
- executor、cleaner、inspector 与 work 项继续在同一 mixed-reorder 事务中提交；任一项写入数不完整必须整批回滚。重复 source 归一成一个确定性写入，并发重试不得共享请求状态或扩大权限。
- 不改变任务类型、`available_actions`、状态机、日期、负责人、计费/房数、媒体、合卡或延期检查接管规则；FR-042 的 `password_only` 排除仍适用于延期检查接管路径。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| executor 排序写入与 fail-closed 边界 | `backend/scripts/tests/test_password_only_task_reorder.ts` | schema/事务接线、本人/他人写时归属、准确日期、scope/type、终态拒绝、重复 source 归一、并发重试请求隔离、行数不完整拒绝与整批回滚契约 | sufficient | `npm run test:password-only-task-reorder --prefix backend` |
| 真实 PostgreSQL 写时守卫、整批回滚与双连接竞争 | `backend/scripts/tests/test_password_only_task_reorder_pg_integration.ts` | PostgreSQL 16 驱动级验证他人/跨日/type/scope/终态/superseded 拒绝；一条未授权时已更新的本人 executor 和先前 work 项整批回滚；并发改派持锁后提交时 stale executor UPDATE 等待并重新核对归属、返回 403 且不写旧顺序 | sufficient | `MZ093_TEST_DATABASE_URL=<dedicated-loopback-db> MZ093_TEST_DATA_DIR=<ephemeral-cluster> MZ093_TEST_DATABASE_WRITE=yes MZ093_TEST_CONFIRM_EPHEMERAL=yes npm run test:password-only-task-reorder:pg --prefix backend` |

### 验证策略

- 使用合成条目、拒绝真实数据库的 mock client、源码事务契约、隔离 loopback PostgreSQL 16 驱动级并发/回滚测试、后端构建和完整质量门；不调用生产 API、不连接共享 Neon 写、不修改真实任务排序。

### 最后验证

- **CRL：** root/CRL-20261101-001 / mobile/CRL-20261101-001
- **Commit：** not committed
- **日期：** 2026-11-01；定向 Root/Mobile 回归、隔离 loopback PostgreSQL 16.15 真实驱动回滚/双连接改派竞争、最终 Root `check:full` 和 Mobile `check:ci` 均通过；Root frontend 56 files / 299 tests，Mobile 82 suites / 728 tests。临时数据库、服务和目录已清理；未连接生产/共享数据库写，未做真机或 OTA 验收。

### 相关 CRL

- root/CRL-20261029-001（MZ-092 延期检查合卡排序授权，独立且保持不变）；paired mobile/CRL-20261101-001。

### 非保护范围

- 不包含普通挂钥匙任务排序、管理端全量排序、数据库迁移/回填、生产数据修正、部署、OTA 或真机验收。

## FR-042：延期检查可靠合卡的展示与排序授权一致

- **维护责任范围：** backend MZ App work-task projection and mixed reorder
- **最后审查日期：** 2026-10-30
- **状态：** active

### 业务保护规则

- Root 将旧延期 checkout 与当天 `inspect_and_hang` check-in 可靠合成一张检查卡时，当前入住检查执行人必须能保存该合卡在当天混合任务列表中的顺序；排序授权必须使用与展示合卡相同的可靠关联、实际检查日和当前执行人，不能继续只看旧延期 source 的计划检查人。
- 新增的接管放行只覆盖同一提交批次中准确的延期 source 与当前 check-in source，二者必须提交相同排序号。缺少配对 source、排序号不一致、跨日、终态、`password_only`、无可靠关系、多条可靠候选、多个延期任务竞争同一 check-in、执行人不一致或无关任务必须 fail-closed；原有本人任务排序权限保持不变。
- 排序仍只写既有 `sort_index_inspector`，不改变任务状态、日期、人员、检查模式、计费、媒体、动作 source、available actions 或任务数量。混合批次保持单事务：任一 source 不可写时整批回滚，不能部分保存。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 可靠延期合卡排序授权与 fail-closed 边界 | `backend/scripts/tests/test_deferred_inspection_checkin_conflict.ts` | 当前执行人接管、旧延期 source 无历史检查员且存在 superseded 同房源候选、同批同序号、无关/歧义/跨日/终态/缺配对拒绝、行锁读取与 mixed-reorder 原子回滚契约 | sufficient | `npm run test:deferred-inspection-checkin-replacement --prefix backend` |

### 验证策略

- 使用纯函数与拒绝生产写入的 mock client 验证授权边界，并运行后端定向测试、构建、Feature Registry 与 CRL 审计；不调用生产排序接口、不修改生产任务。

### 最后验证

- **CRL：** root/CRL-20261029-001
- **Commit：** `7a98c6075bb46946b3373aa82cfd3d1f8a7031db`
- **日期：** 2026-10-30；定向回归、后端编译、完整质量门、精确 staged gate 与独立复审通过；未推送或部署。

### 相关 CRL

- `root/CRL-20261024-002`、`root/CRL-20261027-001`、`root/CRL-20261029-001`；paired Mobile MZ-075 contract remains unchanged.

### 非保护范围

- 不包含 `password_only` 排序、Mobile/OTA 修改、角色权限码、检查/挂钥匙动作授权、任务计费、数据库迁移、生产数据修正或发布。

## FR-041：检查人员补品证据准确来源只读

- **维护责任范围：** backend / paired mobile inspection supplies media
- **最后审查日期：** 2026-10-30
- **状态：** active

### 业务保护规则

- 服务端仅允许当前准确检查职责或有正式检查执行证据的本人读取同源或唯一 canonical 周转内清洁人员的补货/消耗品照片；清洁完成演员用于证明照片归属。原清洁完成照片、问题照、其他检查人的证据不随此权限开放。不同房源/周转、取消/删除/替代、错误来源、无职责、普通无上传者媒体继续拒绝。历史 usage 表无 uploader 的照片必须凭准确持久任务关联和有效清洁演员核定，不能凭 URL 或房号日期授权。读取不产生上传、修改、删除或队列动作。
- 当旧延期 source 没有历史检查员、唯一冲突仅为 `deferred_inspector_missing`，但当天 check-in 与旧 source 仍有唯一可靠周转关系且只有一个当前执行人时，该当前执行人可只读旧 source 的消耗品证据；该例外不得进入旧 source 写授权。其他冲突、无可靠边界、多个有效 check-in、人员不匹配、跨日、取消或替代关系继续 fail-closed。
- Mobile 缩略图和大图均发送同一 Root-issued source IDs 与 inspector scope；历史权限不得由页面入口猜测；403不可作为已授权图片缓存。
- 仅有本人历史检查审计而已不承担当前检查职责时，只能读取不晚于本人正式检查审计时间的清洁证据；使用服务端保存时间并保留毫秒精度，缺少时间失败关闭，不借用同 source 后续检查轮次的资料。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 检查补品证据只读与来源隔离 | `backend/scripts/tests/test_mzapp_form_photo_routes.ts` | 真实本机 Express + 拒写 SQL adapter + 合成对象覆盖同周转读取、历史、改派/撤权、legacy usage、错误来源/演员、无 uploader、403不触存储 | sufficient | `npm run test:mzapp-form-photo-routes --prefix backend` / `check:backend` |
| 延期 source 缺失历史检查员时的消耗品只读接管 | `backend/scripts/tests/test_deferred_inspection_checkin_conflict.ts` | 唯一可靠 check-in 当前执行人可读、旧 source 写仍阻断、其他人员/无可靠边界/多个可靠候选/跨日拒绝、SELECT-only loader | sufficient | `npm run test:deferred-inspection-checkin-replacement --prefix backend` |

### 验证策略

- 仅合成隔离测试，完整后端门禁；真机和真实媒体另行验收。

### 最后验证

- **CRL：** root/CRL-20261030-001
- **Commit：** `7a98c6075bb46946b3373aa82cfd3d1f8a7031db`
- **日期：** 2026-10-30；缺失历史检查员只读接管定向回归、完整 Root/Frontend/Mobile 质量门与精确 staged gate 通过；未做生产回放或真实媒体验收。

### 相关 CRL

- `root/CRL-20261024-008`、`root/CRL-20261027-001`、`root/CRL-20261030-001` / `mobile/CRL-20261024-008`。

### 非保护范围

- 不改变写权限、生产任务、照片、队列、媒体存储、迁移、发布或原生配置。

- `最后验证` 只保存最近一次完整确认该 FR 仍然有效的 CRL、Commit 和日期。
- `相关 CRL` 保存对该 FR 产生实质影响的重要历史变更，可保留多条；完整历史以 `docs/change-release-ledger.md` 为准。
- 测试映射必须说明保护点和测试场景；只登记测试文件名不算覆盖证据。
- `sufficient` 表示当前测试覆盖该保护点；`partial` 表示已有测试但仍有缺口；`not-wired` 表示测试存在但尚未进入对应质量检查；`missing` 表示尚无测试。

## FR-040：挂钥匙事实与整项任务完成状态分离

- **维护责任范围：** backend MZ App work tasks / paired mobile task list and detail
- **最后审查日期：** 2026-11-09
- **状态：** active

### 业务保护规则

- 精确任务已有有效挂钥匙视频时，“已挂钥匙”是独立业务事实；清洁耗材、房源照片或检查照片未齐时，任务整体仍可保持 `in_progress`，缺项必须另行提示并保留服务端授权的补资料动作。
- 活跃自完成退房源已经进入 `keys_hung`、存在同源且有执行人的挂钥匙视频或人工确认、但缺少真正清洁完成审计时，不得同时从活动和历史消失。活动卡终止后必须生成原业务日期的 `pending_review` 只读记录，保留实际挂钥匙人和“已挂钥匙”事实；该记录绝不能冒充 `completed`。已有正式清洁完成审计时以正式记录为准，不生成重复；普通同日检查、仅入住、续住、无演员、已取消/删除/被替代 source、跨任务媒体及其他终态均不得使用此兜底。
- `lockbox_video_url` 本身不是状态依据。`in_progress` 特例必须同时匹配当前 source task、当前仍存在的视频和该任务最新 `upload_access_video` 审计中的 `finalization_pending=true`；若上传后出现前置状态重置或终态后重开，旧审计失效。取消、被替换、已删除视频、重开后的普通旧 URL 或其他任务媒体不能提升状态。
- 挂钥匙视频先于检查照片保存时，视频审计中的缺项只是上传当时的不可变快照；同一 source task 后来存在有效正式检查提交审计或 `save_inspection_photos` 回执时，当前 `key_handover` 投影必须清除 `inspection_photos` 缺项。早于当前视频的旧提交、普通检查媒体、其他 source、补品凭证及 MZ-073 legacy restock `submit_inspection` 审计均不能冒充本次正式检查提交；清洁补品/房源照片等未解决缺项继续保留。
- 已完成事实只可留在单一 source，或唯一一退一入、不同非空订单 ID、相同规范房源/任务日且任务日分别等于出房订单退房日/入房订单入住日的 canonical 周转；仅日期/房源/执行人分组、多 source 模糊组不得传播。移动端不得按房号、日期或订单自行推断或跨任务借用媒体，收到事实 SSE 后必须权威刷新而非局部覆盖合并卡。状态事实不扩大任何角色查看视频 URL 的权限。
- 唯一 canonical 周转在普通 `same_day` 退房检查已正式完成但仍待同一检查人挂钥匙、且 checkout 与活动入住源任务都仍明确分配给该检查人时，Root 必须只投影一张可执行 turnover 卡；完成记录仅作为准确 source 的 `phase_history` 保留，挂钥匙写动作、媒体和审计继续指向拥有正式检查证据的 checkout source。临时/手工 action grant 不算当前任务分配，历史 actor 也不能冒充 checkout 当前写权限。只有同业务日、同检查 actor、无改派/取消/延期关联且候选唯一时可归并；未分配、跨日、人员或来源冲突、多候选必须 fail-closed，不能为消除重复而隐藏无法安全替代的记录；MZ-075 延期检查展示合卡继续由独立可靠关联规则处理。
- 清洁任务“删除”仍是数据库软取消并保留事件/审计；状态更新与明确 lifecycle 事件必须同事务，投影不以 `auto_sync_enabled` 猜测删除，删除项不得重新通过完成审计/媒体并集进入任务列表。没有明确取消状态的 `TASK_REMOVED`（例如 superseded）不得进入取消候选。移动端按最新产品规则统一隐藏所有业务取消/删除项，但正常完成记录继续保留。

- 普通退房/入住视频挂钥匙执行人必须按准确 source、执行人和执行日保留只读挂钥匙执行历史，不以他人的清洁记录、空检查指派或 legacy restock 审计吞掉。该记录不冒充正式检查，不改变结算或媒体权限；同执行人同日已有当前角色可见的真实完成记录时去重，自完成和 password-only 继续独立规则。
- 精确 source 当前视频仍明确缺少正式检查提交时，当前获派检查人保留可执行检查卡，独立挂钥匙事实不使卡片终止；正式提交后只保留准确历史。管理合卡只由活动子项决定当前执行语义，历史执行人只进入 phase_history，不抢占活动检查。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 后端精确任务事实、待补资料、canonical 共享及删除隔离 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | MQ2212 式 `in_progress + finalization_pending` 输出独立事实；OA2804/UT2602 脱敏形态的视频先传、同 source 正式检查后传会只清除 `inspection_photos`，普通媒体及早于当前视频的旧提交不清除且清洁缺项仍保留；正式审计排除 MZ-073 legacy restock；缺 `app_submit_receipts` 时锁定 `42P01` 去回执分支重试的静态契约；取消、superseded、删除视频、URL-only、终态后重开/再终态均不提升；只允许单 source 或订单日期边界精确成立的一退一入 canonical 集合合并；MZ-057 两套脱敏实例形态把 `to_hang_keys` 记录安全嵌入同 actor 活动入住卡，改派/未分配/跨日/延期/取消/多候选全部 fail-closed；两套上传/删除 SSE 同步事实；软删除事务标记并从最终候选排除；原状态不被改写。MZ-107 新 CTE 与缺表回退尚无隔离 PostgreSQL 执行覆盖 | partial | `npm run test:cleaning-inspection-merge --prefix backend` |
| 待挂钥匙操作来源与检查只读边界 | `backend/scripts/tests/test_work_task_actions.ts` | `to_hang_keys` 阶段检查提交入口只读、挂钥匙视频仍可执行；仅当 checkout 与 live check-in 均真实分配同一检查人时合卡，action、媒体和审计继续归拥有正式检查证据的 checkout source，不放宽后端鉴权 | partial | `npm run test:work-task-actions --prefix backend` |
| 自完成已挂钥匙历史兜底与防误完成 | `backend/scripts/tests/test_daily_task_execution_visibility.ts` | 合成 BO1313/OR107 形态：活跃同源 `keys_hung` + 明确演员 + 无清洁完成审计只生成原业务日 `pending_review`；正式完成不重复；普通检查、续住、无演员、superseded 及其他终态 fail-closed；改派保留实际演员 | sufficient | `npm run test:daily-task-execution-visibility --prefix backend` |

| 普通视频执行人历史与待检查真实路由 | `backend/scripts/tests/test_handover_visibility_routes.ts` | 脱敏前日清洁/次日他人挂视频、空检查指派、普通入住、actor 去重、角色变更、人工确认不重复、同属性不同 source、manager 活动语义不被历史抢占、单卡与 phase_history、pending 活动检查及正式提交后历史；实际 Express + SQL-shaped 内存 fixture，非真实 PostgreSQL | partial | `npm run test:handover-visibility-routes --prefix backend`（已由 daily-task-execution-visibility 接入 fast/full） |

配对 Mobile 候选由 `mobile/CRL-20261020-006` 登记并执行本仓库之外的 Jest 覆盖：主标签显示已挂钥匙、资料待补独立显示、补品动作仍可用、取消/墓碑不提升。Root 的登记审计只引用本仓库内可执行的测试路径。

### 验证策略

- 使用合成数据和源码契约测试，不连接生产数据库，不调用生产 API，不写生产数据；再运行 Root/Mobile 各自完整质量门和独立只读审查。

### 最后验证

- **CRL：** root/CRL-20261109-001
- **Commit：** not committed
- **日期：** 2026-11-09；19 个实际 Express 内存夹具、actor/date 与 pending 边界、最终 Backend 完整质量门通过；Web 60 文件 / 332 测试及 lint/build 通过；独立复核的 3 个 P2 已纠正并复查。完整门仍 BLOCKED：未改动 Mobile 基线 884/885 通过，重启队列测试固定保留期限已过，干净基线复现，临时冻结时钟对照通过但不算完整门通过。实际 SQL 执行、浏览器和真机未验收；未提交、推送、部署。

### 相关 CRL

- root/CRL-20261109-001：普通挂钥匙执行历史与正式检查未提交时的活动可见性。
- root/CRL-20261020-007 / mobile/CRL-20261020-006：MZ-053 第 2 点本地配套实现。
- root/CRL-20261024-009：MZ-057 待挂钥匙完成记录与同周转活动入住单卡恢复，保留准确历史与 fail-closed 边界。
- root/CRL-20261024-004：MZ-077 自完成已挂钥匙任务的诚实只读历史兜底。
- root/CRL-20261018-002 / mobile/CRL-20261018-001：延期检查与历史媒体 source 隔离基础。
- root/CRL-20261104-004：MZ-107 正式检查提交纠正旧视频缺项投影。

### 非保护范围

- 不回填历史状态、不迁移数据库、不扩大参与权限或媒体权限；部署、OTA 与真机验收不在本地实现范围。

## FR-039：延期检查在入住变更后的唯一安排、实时归位与结算责任

- **维护责任范围：** backend Task Center / MZ App work tasks / personnel settlement / paired mobile
- **最后审查日期：** 2026-11-06
- **状态：** active

### 业务保护规则

- 终态延期检查只在原有效检查日显示；未完成且逾期的延期检查继续进入当前待办，不能把已完成任务滚动夹到后续日期。
- `inspection_mode`、`inspection_scope`、`inspection_due_date` 或人员变化属于列表成员变化；Mobile 必须绕过冷却立即权威刷新，使任务能跨日、跨周和跨月移入或移出当前范围。
- 纯 `checkin_clean + inspect_and_hang` 的检查执行人沿用 Task Center 已保存的通用 `assignee_id`；存在明确 `inspector_id` 时仍以检查人为准，姓名必须对应最终选中的 ID。普通退房清洁不得把 cleaner/assignee 冒充检查人，`password_only` 继续走现场执行人语义。admin、客服、线下经理与执行人员必须看到同一分配事实，不能把已保存执行人投影为“未分配”。
- 同房源、同一次可靠关联的周转中，延期检查执行日与 `inspect_and_hang` 入住日相同且入住候选唯一时，管理列表合成一张卡；入住任务的执行人、客户需求、入住时间、检查模式与状态优先，原清洁人、媒体、历史 source 和原退房日期保留。入住源确实未分配时继续显示未分配，绝不能继承延期计划检查人；保存执行人只写准确入住 source，刷新后才显示已分配。人员不一致仍可作为提交/责任冲突，但不制造第二张展示卡或静默改派。
- 手工新增入住必须明确表达与已有退房的关系：Root 的纯只读候选接口是 Web/Mobile 唯一候选权威，完成清洁、检查或挂钥匙不会让同房源同业务日的有效退房消失；无效/取消订单、订单房源或退房边界不符、取消/替代/删除任务，以及已有显式入住占用或出现一个或多个 canonical 有效入住候选（包括歧义）的退房均不得返回。唯一可靠候选由客户端默认选中并提示将合卡，多候选必须选择准确退房或明确独立，零候选可明确独立。候选列表加载中或失败时必须保持关系“未知”、禁止保存并允许重试，不能把网络/服务错误伪装成零候选或独立任务；用户明确选择的独立关系在成功刷新后不得被自动覆盖。后端必须在事务锁内复用同一资格规则重新验证，不能依赖客户端选择、同房同日猜测、候选 GET 快照或自动回填旧空关联记录；旧客户端只有在没有可靠候选时才可继续按独立任务创建。Web/Mobile 提交后若后端发现候选已被并发占用或需要重新决策，必须立即使旧关联选择失效、保留其他表单输入并重载当前范围候选，不得反复提交旧 ID；普通网络/未知错误仍保留全部输入且不伪称成功。候选 GET 只做 SELECT，不得触发 schema ensure/backfill/sync、通知或事件；schema 未就绪和查询失败必须 fail-closed。
- 手工新增退房必须使用同一可靠边界反向选择已有入住；关系仍持久化在入住 source 的 `linked_checkout_task_id`，创建退房与写入关系必须处于同一事务和同一周转锁内。单入口“退房+入住”必须把本次新退房 ID 写给本次新入住，不能再生成两个空关联 source；既有两张独立任务只能通过专用原子关联接口补关系，不能放开通用 PATCH 或覆盖另一条有效关系。唯一候选可默认选中，多候选必须显式选择准确的一对或独立，Web/Mobile 存量关联也不能因多候选直接隐藏入口；取消旧退房后可把入住改接新的有效退房；`password_only` 入住不得被反向关联静默改成检查模式。关联只改变关系字段，人员、状态、执行模式、媒体、事件和源任务身份必须保留；实时事件必须包含两条 source 并精确覆盖两侧参与人，不能扩大角色边界。活动关联任一侧经人工 PATCH 单独改房源/日期必须 fail-closed。订单权威同步后来确实改变仍可自动同步的活动订单任务房源或日期时，必须在同一同步事务和稳定锁序内解除已失效的准确旧 link、让订单任务跟随订单值、保留配对源任务/人员/媒体/历史并追加关系解除审计和事件；订单 INSERT trigger、订单更新、worker 与人工关系写入必须把历史房源 code / UUID 规范为同一房源锁域，并把多房源/多日期键全局稳定排序；仅表示变化不得误解绑、清空人员/排期或重复提醒，真实改房才可处理。旧侧参与人可收到关系失效通知，但事件不得披露其不再有权限的新房源/新日期；不得把 job 标成成功却留下旧房旧日任务，也不得自动寻找或猜测新关联对象。非拓扑订单更新继续保留有效 link。`auto_sync_enabled=false` 与终态任务在订单改房/改日期分支保持 `skipped_locked`，不得被自动密码链回填/失效、临时任务接替、延期 replacement 或同日检查范围归一化旁路改写；有权限人员主动确认密码仍是独立显式动作。若两条锁定任务仍是准确 pair 则保留 link，若可移动一侧跟随订单后使关系失效则只解除准确旧 link。拥有 `cleaning.schedule.manage` 的人员必须收到不含订单新房源/日期的持久检查提醒；同一拓扑事故在对侧解绑与锁定侧同步两条路径、以及 worker 重试中只产生一次提醒，之后真实新变更（包括回到旧房日）产生新 episode；提醒、解绑、审计和任务更新必须同事务成功或回滚。该权限在 Mobile `view=all` 只扩大清洁任务读取，不得带出普通线下、维修、深清或其他任务池。订单取消/删除使用独立且已确认的生命周期规则：所有尚活动的订单入住/退房任务即使 `auto_sync_enabled=false` 也必须软取消并退出活动投影，准确 link 同事务解除；独立手工对侧、源行、事件/审计和已完成/终态历史保留，不做物理删除或自动重连。
- 新版 Web/Mobile 创建请求使用稳定 `request_id`；回执必须绑定 actor、规范化完整语义 payload、确定性 task IDs/types 和完成状态，只允许同 actor/同 payload/仍有效任务重放。不同 actor 或载荷、取消/删除/替代任务、缺失/不一致回执必须冲突；不得在回执、日志、DTO 或错误中存原始密码、客资或媒体 URL。无新字段的旧退房客户端保持既有独立创建语义，不按房号日期自动关联；无 request ID 的旧客户端不承诺响应丢失去重。
- Web 合卡编辑只能使用被点击卡片的精确 source IDs，不得按同房源/日期扩张到其他独立任务，并必须把本次各 source 的独立字段和相关订单/手工钥匙更新放进同一个数据库事务：退房旧密码/退房时间、入住新密码/入住时间/晚数、各侧人员与钥匙不得串到另一任务；订单钥匙目标必须属于本次 active task item。任一任务的关联拓扑、终态、权限、字段校验或 deferred inspection reconciliation 失败时整次保存零写入，reconciliation 不得延后到主事务提交之后。Web 与 Mobile 管理编辑都必须以稳定操作 ID 覆盖响应丢失重试；同一 actor + operation ID + 完整递归规范化 payload 只提交一次回执、密码 receipt 和 durable work-task event，同 ID 换 payload 返回冲突，成功后的后续真实编辑使用新 ID，禁止按内容宽泛去重吞掉合法操作。Mobile 合卡必须用逐任务 items 把退房/入住时间绑定各自精确 target，缺失或方向错误时 fail closed。
- 合卡必须显示“是延期检查”及实际 `原退房日期 → 本次检查日期`，缺失日期不得猜测。卡片标题只描述当前展示业务日真实发生的任务：历史 checkout source 不能让延期执行日冒出“退房”；若该日另有真实 checkout，权威投影必须以准确 source 业务日保留。没有显式 link/replacement 或唯一有效订单边界、多条可靠候选、不同周转及 `password_only` 必须保持独立并 fail-closed；列表合卡不删除源任务、不重复计数、不转移检查费或媒体。
- 没有显式延期-入住关联的历史逾期检查必须按 canonical source 独立于后来同房源任务；日/周/月查询和管理端/合作方视图都不能仅凭“投影日期 + 房源”混合检查模式、人员、状态或媒体。重开任务保留的历史钥匙照片和挂钥匙视频只作为证据，当前 `assigned` 等未完成状态不得被媒体反向提升为 `in_progress` 或 `keys_hung`；正常同日退房/入住仍按既有 turnover 规则合并。
- 检查费按有效安排的房源、入住执行日期和计划检查人计入，每日费率与房源去重规则不变，且不依赖照片数量或上传状态。自动替换关联最终入住检查证据，但任一实际提交人或执行指派与计划检查人不同时转人工复核，绝不自动转移检查费。
- 取消、删除、改派和无效订单不得继续给旧责任人计费；已审核/已付款快照保持不可变。本规则不自动回填或重算历史异常记录。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 终态精确日期、未完成逾期、source 隔离与纯入住检查执行人 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 已完成/取消延期不滚入后续范围；MSQ1905E 日/周/月投影保留未完成旧任务但与新任务分组隔离；FO1602 正常同日退房/入住仍合并；纯入住仅 assignee、显式 inspector 优先、姓名不混配、空分配、普通退房及 `password_only` 边界 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| 入住衔接、密码任务独立和执行人冲突 | `backend/scripts/tests/test_deferred_inspection_checkin_conflict.ts` | 全延期窗口链接、原退房日、密码排除、跨日重复入住与人员不一致冲突、两层合并的全部冲突 source 并集、无关联延期 source 的两层隔离和内部字段清理、自动 replacement/restore/relink 同一 fail-closed 安排、稳定顺序事务锁、原 source 重定向、scope 成员事件及正确 action source contract | sufficient | `npm run test:deferred-inspection-checkin-replacement --prefix backend` |
| 延期检查 + 入住可靠关联 | `backend/scripts/tests/test_deferred_inspection_checkin_conflict.ts` | 显式 link / replacement / 唯一订单边界；同日唯一候选；人员冲突只保留责任冲突；多候选、无关候选、跨日及不同周转拒绝合卡 | sufficient | `npm run test:deferred-inspection-checkin-replacement --prefix backend` |
| Web 单卡、入住优先与未分配 | `backend/scripts/tests/test_task_center_daily_projection.ts` | 入住执行人/客需/时间优先；原清洁人和日期保留；明确 inspector 优先；真正未分配不继承延期检查人 | sufficient | `npm run test:task-center-daily-projection --prefix backend` |
| Web 合卡标签与准确保存 source | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 普通入住不显示标签；标签为“是延期检查”；缺日期不猜；合卡只保存入住 source，普通 turnover 仍保留既有 source 集合 | sufficient | `npm run test --prefix frontend -- src/app/task-center/taskCenterDisplay.test.ts` |
| 未分配 → 保存入住执行人 → 刷新 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 合卡初始未分配且不继承延期检查人；Task Center 本地 HTTP 保存只写入住 source；延期 source 不变；刷新仍为一张卡且显示已分配 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| 手工入住候选、关联决策与并发重验 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 只读最小 DTO 与无写副作用源码契约；显式 SELECT 列必须存在于真实 schema/migration；完成/挂钥匙/检查/清洁状态保留；无效/取消/缺失/跨房源/错边界订单、取消/替代/删除、显式及单/多 incoming 边界占用排除；唯一候选缺决策拒绝后可准确关联；多候选要求选择；显式独立不被同日退房冒充 turnover；矛盾决策拒绝；无候选旧客户端兼容；并发双提交仅一方成功 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| Web Root 候选权威与加载失败保护 | `frontend/src/lib/cleaningDailyMerge.test.ts` | Web 不再从 calendar projection 推导候选；Root DTO 保留 completed/keys_hung 且丢弃非契约字段；畸形/错房源/错日期响应 fail-closed；加载中与失败禁止保存并可重试；0/1/多候选三态；同 scope 重试保留人工独立，切房源/日期立即清旧选择；乱序响应不得覆盖当前 scope；关系并发占用仅清旧选择并重载候选；顶层新增和已有卡新增另一侧遇 replay conflict/inactive 时冻结表单、刷新权威列表并要求关闭核对，不换 request ID | sufficient | `npm run test:cleaning-daily-merge --prefix frontend` |
| 退房反向关联、成对创建、存量补关联与创建回执 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 反向候选最小 DTO、手工/订单入住、0/1/多候选、`password_only` 拒绝、取消旧退房后重建、既有两卡原子补关联与真幂等、三候选拒绝、两 source/两侧参与人实时刷新、人员/媒体保留、人工单边移日拒绝、成对创建内部 link、actor/完整 payload 回执、取消后重放拒绝、并发重放、create_mode/task_type 矛盾拒绝与一致旧客户端兼容；PostgreSQL 分支以源码锁序/事务契约覆盖，尚无独立真实 PG 双连接执行 | partial | `npm run test:cleaning-inspection-merge --prefix backend` |
| 网页多类型编辑保存 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 本机 Express 覆盖独立/显式关联入住、独立/显式关联退房和 `stayover_clean` 的网页 payload：客需、日期/状态、人员、入住/退房时间、钥匙与合成密码边界；订单钥匙、错误密码方向和双向关联移日继续拒绝 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| 显式周转锁、Web 合卡原子保存与 Mobile 重放/局部回执 | `backend/scripts/tests/test_cleaning_turnover_topology_lock_pg_integration.ts` | 隔离 PG16 复现旧 SQL 两分支 `0A000`，直接验证生产守卫的缺失 property 与关联任务事务行锁；真实生产 Express 覆盖既有单任务 PATCH、Web `POST /cleaning/tasks/atomic-patch` 与 Mobile manager-fields。两任务保存分别读回退房/入住密码、时间、人员、客需和不同钥匙；纯退房独立房源且无未来入住时，钥匙与退房时间原子写入精确退房任务及其订单，并在 HTTP 成功前产生 durable event、同 operation 重放零新增；第二任务拓扑冲突、`cancelled/ready/completed/done`、无关订单钥匙和 deferred reconciliation 故障均使整次 receipt/event/字段回滚；manual→order 关联在等待任务行锁期间变化时 Web 拒绝旧手工目标，Mobile 按锁后当前订单更新；锁后有效钥匙值未变化时只保存 operation receipt、不新增 task event；Mobile 合卡时间逐任务写入且错误方向拒绝；版本化响应只包含实际受影响 task 的最终权威字段、序号与必要投影刷新标记，幂等表完整行不存密码值且 credential payload hash 使用服务端域隔离 HMAC、不等于可枚举的无密钥摘要，响应丢失重放重新读取权威值且不重复事件；durable event 在 HTTP 返回前可见；权限结果与旧 PATCH 一致；相同语义的递归键序/数组顺序变化仍重放零新增、同 ID 换 payload 409、后续新操作正常写入，密码事件保持脱敏 | sufficient | 显式隔离 PG 环境运行 `npm run test:cleaning-turnover-topology-lock:pg --prefix backend` |
| 订单改房/改日及取消后的关系与生命周期一致性 | `backend/scripts/tests/test_cleaning_sync_v2.ts` | 可自动同步的活动入住和退房两个移动方向均跟随订单并解除失效旧 link；历史任务使用房源 code、订单使用同房源 UUID 时先规范到同一身份，全目标 canonical 锁键全局排序，表示变化不解绑、不清人员排期、不重复提醒，真实改房才解绑；同订单两侧一起移动到同一最终拓扑时保留仍有效 link；非拓扑订单更新保留关系；原手工源任务、人员与证据保留；新位置有候选也不自动重连；锁定/终态任务在改房改日时保持原位置和执行证据并跳过全部后处理旁路，关系失效时仅准确解绑；取消/删除时普通与停止自动同步的活动订单入住/退房均软取消，独立手工对侧和完成历史保留；检查提醒按实际 `cleaning.schedule.manage` 持久投递，同一事故 direct/backfill/跨路径重试幂等；解绑后人工重建同一 pair 再发生相同目标事故时依据精确 link 事件版本生成一次新提醒；真实 PG 双连接/回滚/事件与通知原子性待隔离环境 | partial | `env -u DATABASE_URL -u TEST_DATABASE_URL npm run test:cleaning-sync-v2 --prefix backend` |
| 取消任务退出活动投影 | `backend/scripts/tests/test_daily_task_execution_visibility.ts` | 普通及停止自动同步的活动入住/退房软取消后不再进入待执行活动投影；已完成/终态历史仍可审计且不被改写 | partial | `env -u DATABASE_URL -u TEST_DATABASE_URL npm run test:daily-task-execution-visibility --prefix backend` |
| 手工显式周转媒体读取 SQL 边界 | `backend/scripts/tests/test_mzapp_form_photo_read.ts` | SQL 加载显式 link；准确关联可按既有参与人边界读取配对证据；独立关系继续隔离 | partial | `npm exec --prefix backend -- ts-node --transpile-only backend/scripts/tests/test_mzapp_form_photo_read.ts` |
| 手工显式周转媒体路由授权边界 | `backend/scripts/tests/test_mzapp_form_photo_routes.ts` | 显式手工 pair 的准确入住参与者可读取配对钥匙证据；取消、错误 source、改派撤权与无职责继续拒绝，路由夹具不产生写入 | partial | `npm run test:mzapp-form-photo-routes --prefix backend` |
| Web 退房反向候选与竞态保护 | `frontend/src/lib/cleaningDailyMerge.test.ts` | 反向 DTO 白名单、0/1/多候选、失败未知、scope 切换和刷新协调 | partial | `npm run test:cleaning-daily-merge --prefix frontend` |
| Web 合卡原子 payload、精确卡片 source、重放身份与跨日保护 | `frontend/src/lib/cleaningTurnoverEditPlan.test.ts` | 点击卡片只采用其精确 entity IDs，不扩张到同房源/日期其他任务；跨日或现有任务未保存修改在任何写入前拒绝；各 source 的密码、时间、晚数和手工钥匙不串写；订单钥匙冲突 fail closed；同一弹窗同一语义失败重试复用随机不透明 operation ID，内容变化或重新打开生成新 ID，低熵密码不参与可观察 ID 派生；helper 生成单个逐任务/订单更新提交体并由页面交给 atomic-patch（未冒充真实浏览器操作） | sufficient | `npm run test --prefix frontend -- --cache=false src/lib/cleaningTurnoverEditPlan.test.ts` |
| Mobile 双向新增、存量补关联与弱网重放 | `mz-cleaning-app-frontend/src/lib/manualTurnoverLink.test.ts` | 基于最新 Dev 既有权威候选/竞态/重启保护增加退房反向候选、稳定 request ID、409 刷新和专用存量关联；不沿用旧 main 实现 | partial | `CI=true npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/manualTurnoverLink.test.ts` |
| Mobile 排班管理权限边界 | `mz-cleaning-app-frontend/src/lib/roles.test.ts` | 具备 `cleaning.schedule.manage` 的自定义角色可进入准确的清洁管理任务范围，普通清洁角色不能借管理提醒扩大读取范围 | partial | `CI=true npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/roles.test.ts` |
| Mobile 管理提醒深链 | `mz-cleaning-app-frontend/src/screens/notices/NoticeDetailScreen.test.tsx` | 有权限管理人员可从持久提醒进入任务检查位置；无权角色仍 fail closed，提醒不披露变更后的新房源或日期 | partial | `CI=true npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/notices/NoticeDetailScreen.test.tsx` |
| 检查费归属与提交人不一致 | `backend/scripts/tests/test_personnel_settlement_mz034.ts` | 自动替换按入住执行日取证、终态 deferred 不重新吸附后来入住或制造 owner 冲突、UI source 隔离不折叠结算 source/服务日、显式责任人、执行指派冲突、错误提交人先传而计划人后传仍双边警告且不计费 | sufficient | `npm run test:personnel-settlement-mz034 --prefix backend` |
| 并发重复提交去重 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 行锁、两套检查照片 step receipt、相同提交重放、不同载荷冲突及旧完成入口相同视频语义重放 | sufficient | `npm run test:idempotency-submit-id-contract --prefix backend` |
| Mobile 跨范围权威归位 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | membership 事件绕过冷却并跨月移动到服务端返回日期 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/workTasksStore.test.ts` |
| Mobile 原退房、冲突与历史 source 展示 | `mz-cleaning-app-frontend/src/screens/tabs/TasksScreen.test.tsx` | 展示原退房日、计划检查人和入住执行人，并说明不自动转费；管理视图同时保留 MSQ1905E 当前退房/Oscar 与旧延期/Angela，两者均为已分配且不显示已挂钥匙 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tabs/TasksScreen.test.tsx` |

### 验证策略

- 使用合成内存/fixture 数据执行 Root 聚焦契约、后端编译、Mobile 类型检查与 Jest；涉及 PostgreSQL 锁语义时使用显式确认的 loopback 随机端口专用临时库，再运行两个仓的完整质量门和独立只读复核。
- 不连接生产数据库，不回放订单，不运行 migration，不调用生产写接口；真实账号跨周/月和弱网设备流程需另行验收。

### 最后验证

- **CRL：** root/CRL-20261105-002
- **Commit：** not committed
- **日期：** 2026-11-06；MZ-109 两处锁范围最小修复、网页 Express 多任务/多字段保存矩阵、PostgreSQL 16.15 旧错复现/生产守卫/缺失 property/两连接行锁及真实 Express HTTP PATCH + PG 保存/读回/回滚、Root/Web/Mobile 完整 `check:full` 通过；固定共享 Preview 因含其他未提交业务改动未做浏览器 walkthrough，未连接或写入生产数据库，未提交、推送、部署或做生产账号验收。

### 相关 CRL

- root/CRL-20261011-007、root/CRL-20261014-004：检查安排、历史快照与结算日费率基础。
- root/CRL-20261018-002 / mobile/CRL-20261018-001：MZ-049 延期检查入住衔接、source 隔离、实时归位和结算责任闭环。
- root/CRL-20261104-006 / mobile/CRL-20261104-001：新增退房反向显式关联、成对创建、存量补关联与创建回执候选。
- root/CRL-20261105-002：MZ-109 网页任务编辑时显式周转查询限定只锁任务表，并补充多任务/多字段与真实隔离 PostgreSQL 回归。
- root/CRL-20261105-006 / mobile/CRL-20261105-001：Web 合卡整体原子提交与 Web/Mobile 响应丢失重放幂等。

### 非保护范围

- 历史三条异常记录的回填/重算、生产数据修复、数据库 migration、部署/OTA、真实设备和生产账号验收。

## FR-038：MZ 直订官网展示候选与诚实搜索边界

- **维护责任范围：** booking frontend / backend guest site / web admin / local preview tooling
- **最后审查日期：** 2026-10-14
- **状态：** active

### 业务保护规则

- 首页、Our Story、Contact、公开房源列表和公开详情必须共享同一品牌导航与公开字段白名单；草稿、归档、内部 code、真实地址、内部备注、渠道名称及精确坐标不得进入匿名页面。
- 首页搜索仅验证并传递 `area/checkin/checkout/guests` 到真实 `/properties` 列表。列表可按公开区域和人数筛选并保留 URL/Back/Forward 状态，但日期只作为计划条件传到详情，不得声称已经查询 Hostex 实时空房、锁房或价格。
- 首页搜索 CTA 和结果页必须明确区分“浏览匹配房源”与“检查实时可订性”；在 Hostex 未接入时不得显示伪价格、伪库存或可订承诺。
- 房源详情只允许公开 GET；日期冲突结果仍需人工确认。页面不得创建询单、订单、付款或确认记录；评价、价格和政策缺失时必须显示诚实空状态。
- 首页留言和 `/contact` 物业管理咨询必须复用 `POST /public/guest-site/contact-messages`、稳定 submission ID、十分钟去重、数据库失败关闭及后台 `guest_site_inquiries` 权限；只有返回持久化记录 ID 才显示成功。mock 不能冒充真实 DEV 持久化。
- 本地 guest-site 预览只允许登记且与生产指纹不同的 `MZ-Dev-Preview`，只绑定 loopback、只读 startup warmup、关闭同步/通知/邮件/结算/PDF worker，并在五分钟没有真实浏览器活动后停止。任何身份不明、缺少生产对照或 schema 未就绪状态必须 fail closed。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 首页搜索进入真实列表并保留四项参数，不再进入详情占位 | `booking-frontend/tests/homepage-contracts.test.cjs` | 源码契约覆盖真实列表路径、四项参数和诚实 CTA/说明 | sufficient | `npm run test:homepage --prefix booking-frontend` |
| 首页搜索在 390px 浏览器中的落地、刷新与返回恢复 | `booking-frontend/tests/homepage-browser-qa.cjs` | 校验错误、Docklands/日期/3 人参数、列表落地、刷新和返回恢复 | partial | `npm run test:browser:homepage --prefix booking-frontend`; Mac Chrome 当前运行验收另记 CRL |
| 列表公开白名单和组合筛选纯函数 | `booking-frontend/tests/property-listing.test.mjs` | 区域/人数组合、空态和公开字段归一化 | sufficient | `npm run test:properties --prefix booking-frontend` |
| 列表零 availability/业务写入与 URL 契约 | `booking-frontend/tests/properties-listing-contracts.test.cjs` | 源码保护公开 GET、查询串与无业务写入 | sufficient | `npm run test:properties --prefix booking-frontend` |
| 列表 desktop/mobile、重置、Retry、Back/Forward 和详情往返 | `booking-frontend/tests/properties-listing-browser-qa.cjs` | fixture 浏览器覆盖筛选状态、错误恢复和详情返回 | sufficient | `npm run test:browser:properties --prefix booking-frontend` |
| 详情公开 GET、相册/地图/日期/规则交互及无订单/付款路径 | `booking-frontend/tests/property-detail-contracts.test.cjs` | 源码契约保护公开读接口、无写入和地图 suburb-centre reference | sufficient | `npm run test:property-detail --prefix booking-frontend` |
| 详情五宽浏览器流程 | `booking-frontend/tests/property-detail-browser-qa.cjs` | fixture/只读 DEV 浏览器覆盖相册、地图、日期与错误恢复 | partial | `npm run test:browser:property-detail --prefix booking-frontend`; Mac Chrome 当前运行验收另记 CRL |
| Contact 持久化、去重、失败关闭和后台权限 | `backend/scripts/tests/test_guest_site_contact_messages.ts` | adapter 契约覆盖稳定 submission ID、去重、数据库失败与权限 | sufficient | `npm run test:guest-site-contact-messages --prefix backend` |
| Contact 七字段表单防重、重试与输入保留 | `booking-frontend/tests/contact-design-browser-qa.cjs` | 五宽 mock 覆盖校验、防重、失败保留与重试；真实 DEV + 登录后台 E2E 仍需单独证据 | partial | `npm run test:browser:contact-design --prefix booking-frontend` |
| 官网编辑权限、版本冲突、草稿隔离、独立发布与 Blog 状态 | `backend/scripts/tests/test_guest_site_editorial.cjs` | 临时 PostgreSQL + 真实 HTTP：Our Story、条款、隐私、Blog；后台标签读取实际 API 状态字段 | sufficient | `npm run test:guest-site:ci` |
| guest-site 服务 fail-closed、loopback 与活动会话停止 | `scripts/tests/test_dev_guest_site_services.mjs` | 预览身份检查、活动 token/origin、端口归属、停止与连接释放 | sufficient | `npm run test:dev-guest-site-services` |
| 登记 DEV 身份、worker 关闭和生产指纹隔离 | `scripts/tests/test_dev_preview_guard.mjs` | 预览环境净化、生产对照与危险 worker 门禁 | sufficient | `npm run test:dev-preview-guard` |

### 验证策略

- 先在最新 `origin/Dev` 的独立候选中完成源码/契约/typecheck/build，再运行不接数据库的 fixture 浏览器矩阵。
- 只有候选自身的 DEV 身份守卫和只读连接验证通过后，才允许启动 3004/3006/4012；不得执行 migration、同步、回放、重算或生产写入。
- 当前运行截图必须来自用户 Mac 指定浏览器并逐张检查；物理 iPhone/Safari、Hostex、支付、部署和旧 Wix 切换不属于本规则的完成证据。

### 最后验证

- **CRL：** root/CRL-20261014-006
- **Commit：** not committed
- **日期：** 2026-10-14

### 相关 CRL

- root/CRL-20261014-006：从冻结共享工作树精确恢复展示官网到最新 Dev 基线，并修正首页搜索漏斗。

- root/CRL-20261204-004 / 005 / 006：官网编辑发布及 Blog 状态；使用私有测试库做本地与 CI 回归。

### 非保护范围

- Hostex 实时空房/价格/评价、下单、支付、确认、法务正文、生产 migration、部署/DNS/Wix 切换及真实设备验证。

## FR-037：开发 Preview 五分钟无真实活动自动停止

- **维护责任范围：** backend / web / local tooling
- **最后审查日期：** 2026-10-10
- **状态：** active

### 业务保护规则

- 只有显式 dev Preview 会话启用 300 秒空闲停止；生产、TestFlight、OTA 和普通 Mobile 单独运行不得启用。
- 浏览器/Mobile 真实交互和有意义的后端业务请求续期；health、SSE、HMR、静态轮询与活动报告自身不得续期。
- 同一 Preview 会话统一停止它启动的 Web、backend 和可选 Metro，不访问数据库或发送通知。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 300 秒空闲、噪声排除与 dev 门禁 | `scripts/tests/test_dev_preview_idle.mjs` | 虚拟时钟覆盖真实活动续期、噪声不续期、受管进程停止和非 Preview 禁用 | sufficient | `npm run test:dev-preview-idle` |
| 后端请求活动分类 | `backend/scripts/tests/test_dev_preview_activity.ts` | 业务写请求续期，health/SSE/活动端点和非 dev 环境不续期 | sufficient | `npm run test:dev-preview-activity --prefix backend` |

### 验证策略

- 运行隔离控制器测试、后端分类契约、前后端类型/构建及完整质量检查；不启动服务或连接数据库。

### 最后验证

- **CRL：** root/CRL-20261010-003
- **Commit：** not committed
- **日期：** 2026-10-10

### 相关 CRL

- root/CRL-20261010-003：整合 MZ-011 的统一 Preview 生命周期与空闲停止。

### 非保护范围

- 真实终端进程树、浏览器/真机人工验收、部署平台和生产运行时。

## FR-036：日常任务统计与当前入住客人通知记录

- **维护责任范围：** backend / web / paired mobile
- **最后审查日期：** 2026-11-01
- **状态：** active
- **候选发布门禁：** MZ-010 当前候选把人工通知留痕扩展到所有订单绑定入住，并为无订单手工入住增加独立任务状态/审计链；挂钥匙后的只读工作记录只能保留精确订单或任务动作。扩展后的完整 Root/Mobile 门禁、隔离数据库事务验证、独立复审、模拟器/真机和发布授权仍待完成，未发布。

### 业务保护规则

- 每日统计只能消费 FR-035 已授权的执行任务；入住与退房按房源/业务日期合并一次，线下任务独立计数。
- “已通知客人”是外部通知后的人工留痕，不发送消息；它适用于所有当前订单绑定入住，以及 Melbourne 当天仍有效、未关联订单并已完成挂钥匙的手工入住。客户端不得自行推导动作，必须消费 Root 返回的精确 `orders` 或 `cleaning_tasks` source。
- 无订单手工入住必须使用独立的任务级当前状态、单调版本、任务行锁、任务/操作 ID 唯一幂等收据和追加式审计；只有当前生效 `customer_service` 且具备独立 guest-ready 权限可操作。任务取消、替代、变为历史、日期改变、挂钥匙证据与当前执行人不一致或权限撤回后均 fail closed。
- 手工任务后来关联订单时不得把任务 marker 自动迁移、覆盖或双写订单 marker；订单链成为当前权威，关联前任务留痕仅作为明确标注的只读历史，审计保留任务快照与动作时关联状态。
- 结构化“钥匙外挂”由当前客服明确登记/取消，不从自由文本、订单备注或钥匙套数推断；严格早于 15:00 的自动早入住和钥匙外挂继续作为 `requirement_reasons` 元数据，必须复用 `buildCleaningTurnoverDisplay()` 的 canonical `is_early_checkin`，但不再决定人工通知留痕是否存在。
- 通知 marker 必须绑定当前 check-in task ID 与单调资格代际；入住时间或当前入住身份实际变化后旧 marker 只保留为历史审计，新代际必须重新确认通知。登记/取消钥匙外挂不得清除当前代际的人工通知 marker。
- 无订单任务 marker 与挂钥匙证据同样必须绑定 `guest_ready_checkin_requirement_version`；关联/取消关联、取消/重开、改期、换房、任务类型或任一执行人变化后，旧 marker/视频/人工确认不得复活。上线后的 A→B→A 必须推进两次单调代际；迁移不得批量更新历史任务或订单。上线前已有改派审计时，旧订单 marker 和跨表视频证据必须严格晚于最近一次 `assignment_changed`；同表人工确认按 `(occurred_at, sequence_no)` 顺序比较，因此同一事件内同时改派并确认挂钥匙有效，更早的同时间确认失败关闭。改派后重新完成的合法证据继续有效。上线前 legacy 证据只允许版本 0 且日期、房源、当前执行人/安排快照精确匹配；显式 null、畸形/超长 metadata 与非零代际都 fail closed。
- Mobile/Web 读取与写接口必须同样排除同房源、同日期的其他订单竞争 check-in；存在竞争时 projection 和动作 fail-closed，不能先显示旧“已通知”再等提交冲突。
- 普通入住新增的标签、状态和所有可变动作只提供给当前生效角色 `customer_service`；admin、offline manager、cleaner、inspector 以及仅附带客服角色但当前已切换到其他角色的账号都不得收到普通入住投影或操作。修复前已存在的早入住/钥匙外挂只读状态仍可按工作记录 `guest_context` 能力展示给授权执行人/经理，但不得携带 mark/revoke/register/cancel 动作，不能借本次扩展扩大为普通入住状态。
- 共享实时刷新事件不得携带客服专属通知 projection；只用变更字段触发按当前角色重新拉取，避免向非客服泄漏状态、人员、时间、订单或版本。
- 后台订单同步 create/update/cancel 改变 check-in 资格身份时，任务写入与空 payload 失效事件必须同事务提交；Mobile 对带 guest-ready 权威字段的 list 或 membership 事件先强制完整刷新，再处理一般成员变化。
- mark/revoke/register/cancel 必须使用对应订单或任务权威校验、审计、单调版本和幂等语义；幂等重放返回当前权威状态而不是历史资格，并从独占 task 锁开始，不能通过 SHARE→UPDATE 升级造成并发重放死锁。订单 mark 必须重新核对当前 check-in 唯一、订单绑定有效，并要求房源已 `ready` 或该精确 current check-in 的同代际挂钥匙证据；后者只为没有配对 ready 行的仅入住/仅挂钥匙执行补足完成权威。无订单 task mark 必须重新锁定精确任务并核对有效 `checkin_clean`、当天、仍未关联订单和挂钥匙证据。挂完钥匙后的只读工作记录只能保留服务端授权且 `source_type/source_id` 精确匹配的 mark/revoke；取消、替代、无访客上下文或非客服角色不得保留。记录事实不发送消息，独立权限不能由通用任务编辑权限隐式获得。
- Web/Mobile mutation 回执只可覆盖请求发出时仍为相同 source 且相同预期版本的缓存；若实时事件或其他页面已推进同一来源版本，延迟旧回执必须跳过，等待/保留新权威状态。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 权威可见性先行和分组去重 | `backend/scripts/tests/test_daily_task_execution_stats.ts` | 审核/未分配任务不计数、同房源周转去重、线下独立计数 | sufficient | `npm run test:daily-task-execution-stats --prefix backend` |
| 通知状态、角色、全入住类型、特殊原因元数据、订单/任务权威、幂等和审计 | `backend/scripts/tests/test_guest_ready_notification.ts` | 普通/早入住/钥匙外挂、无订单任务 mark/revoke/no-op、完成记录精确 source、关联前只读历史、取消/替代/日期/挂钥匙/角色门禁、版本、migration 与审计 contract | sufficient | `npm run test:guest-ready-notification --prefix backend` |
| 无订单任务 PostgreSQL 约束、代际证据与锁等待 | `backend/scripts/tests/test_guest_ready_notification_sql_integration.ts` | 随机 schema 合成数据验证 migration rerun、marker 代际、assignment A→B→A、最近改派前后证据、同事件改派并挂钥匙、legacy v0、非零代际失效、显式 null/200 位 metadata、latest exact/wrong performer、唯一操作 ID、rollback、重开 fresh snapshot、ready 行共享锁与并发 receipt exclusive serialization | sufficient | `MZ010_TEST_DATABASE_URL=postgresql://127.0.0.1:<port>/mz010_test_<id> MZ010_TEST_DATABASE_WRITE=yes npm run test:guest-ready-notification:sql --prefix backend` |
| 无订单任务真实鉴权 HTTP/SQL mark/revoke | `backend/scripts/tests/test_guest_ready_notification_http_integration.ts` | localhost 随机 schema 和合成账号验证匿名/非客服拒绝、客服 mark/replay/stale/revoke、关联订单冲突、数据库当前角色撤回、追加式审计和 no-message marker | sufficient | `MZ010_TEST_DATABASE_URL=postgresql://127.0.0.1:<port>/mz010_test_<id> MZ010_TEST_DATABASE_WRITE=yes npm run test:guest-ready-notification:http --prefix backend` |
| 后台同步资格字段差异 | `backend/scripts/tests/test_cleaning_sync_v2.ts` | check-in 资格字段差异与非 check-out 误触发 | sufficient | `npm run test:cleaning-sync-v2 --prefix backend` |
| 后台同步实时失效 contract | `backend/scripts/tests/test_guest_ready_notification.ts` | create/update/cancel 空 payload 事件、无 client 原子事务和跨订单 read projection fail-closed | sufficient | `npm run test:guest-ready-notification --prefix backend` |
| Web 统计与通知展示 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 两组计数、订单/任务 mutation source、关联前只读历史与通知标签角色隔离 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/app/task-center/taskCenterDisplay.test.ts` |
| Web 钥匙外挂合同 | `backend/scripts/tests/test_guest_ready_notification.ts` | task-center projection/action 与 Web 提交当前角色门禁 | sufficient | `npm run test:guest-ready-notification --prefix backend` |

### 验证策略

- 运行纯契约、前后端类型/构建和完整质量检查；迁移、并发锁与真实鉴权路由只在获批的 localhost 一次性 PostgreSQL、随机 schema 和合成数据中验证，生产与真机仍单独验收。

### 最后验证

- **CRL：** root/CRL-20261011-001
- **Commit：** not committed
- **日期：** 2026-10-11

### 相关 CRL

- root/CRL-20261010-002：整合 MZ-010 的分组统计和通知记录。
- root/CRL-20261011-001：收窄通知标签/动作到当前客服，保留 canonical 自动早入住并新增结构化钥匙外挂登记/取消。
- root/CRL-20261101-002：MZ-010 扩展所有订单绑定入住、恢复挂钥匙完成后的动作，并新增无订单手工入住任务级留痕链。

### 非保护范围

- 自由文本自动分类、历史审计记录删除、真实消息发送、migration/真实订单/账号写入、设备或浏览器人工验收。

## FR-035：日常任务执行列表权威可见性

- **维护责任范围：** backend / web / paired mobile
- **最后审查日期：** 2026-11-10
- **状态：** active
- **候选发布门禁：** 当前新增 `root/CRL-20261110-002` 仅为本地候选，尚未提交、推送或发布；MZ-099 相关基线与本次候选分开记录。

### 业务保护规则

- 日常执行列表必须排除审核中和已关闭任务；来源审核事实优先于规范化的通用状态。
- 普通线下任务按 `task_kind=offline` 与权威 `source_type` 分类，不按标题猜测。admin、offline_manager、customer_service 的 `all` 视图必须按所选日期显示普通线下任务的未指派、已指派、未完成和已完成状态；过去、当天和未来日期采用同一规则。
- 已排期且仍有效的未分配 `stayover_clean` 是管理安排面的窄例外：Web Task Center 与 admin、offline_manager、customer_service 的 Mobile `all` 视图必须显示并允许进入既有安排流程；普通清洁员 `mine`、管理角色 `mine` 和仅开启普通未分配线下任务开关的投影仍不得看到。该例外不得通过把入住中清洁伪装成周转任务实现，也不得放宽维修、深清、日用品或其他未分配任务。
- 未分配入住中清洁可保留持久化 `inspection_mode=self_complete` 业务事实，但 Web 卡片在真实清洁执行人产生前不得显示“自完成”；任何清洁任务在没有真实 assignee/cleaner/inspector 时不得因 `String(null)` 显示“钥匙未上传”。分配后沿用既有自完成与钥匙流程。
- 合作执行角色只能取得分配给本人或本人作为手工参与者的任务，客户端不得通过 `view=all` 或通用日历权限扩大范围。
- 维修、深清、日用品等房源跟进类型必须采用另一套 assignment-first/fail-closed 规则：未指派不进入 Mobile，指派后管理角色可见，合作方仍只看本人任务。Web 的可维护房源候选池不得混入普通线下任务。
- 普通已完成线下任务和合法周转任务继续可见；列表与按日计数必须消费同一个可见性投影。
- 审核和历史记录不删除，只从执行列表移除；客户端不得自行放宽服务端投影。
- 既有清洁管理 `all` 池内，退房、入住、入住中清洁不能仅因未分配而消失；`pending_decision` 入住的管理检查投影沿用真实任务日，不得因未决定检查方式而漏卡；退房保持原清洁阶段，不新增待决定检查阶段。仅改密码入住也允许空执行人的管理展示，但不得据此授予执行或本人排序。默认个人投影、员工权限、延期日优先级和失效/终态筛选保持不变。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 管理全部任务日期与分配边界 | `backend/scripts/tests/test_handover_visibility_routes.ts` | 三个管理角色、退房/入住/入住中清洁已分配及未分配、pending-decision、仅改密码、原 schedule 权限、mine/员工 all、无执行权限与终态/取消/失效；真实 SQL CTE 与真机不在此内存 HTTP 测试范围 | sufficient | `npm run test:daily-task-execution-visibility --prefix backend` |
| 待决定检查的管理日期 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 默认关闭、管理 opt-in、过去/当日/未来、空/无效/范围外日期、旧 due-date 不覆盖、同日/延期/self-complete/checked-done 不变 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| Root 权威状态/类型/分派/角色/日期矩阵 | `backend/scripts/tests/test_daily_task_execution_visibility.ts` | 三个管理角色、合作方 self 范围、普通线下与房源跟进分类、未分配入住中清洁只进入 Web/manager-all、过去/当天/未来状态与严格 `view=all` 角色门禁 | sufficient | `npm run test:daily-task-execution-visibility --prefix backend` |
| Root 列表与按日计数一致 | `backend/scripts/tests/test_daily_task_execution_stats.ts` | 管理视图的普通未指派线下任务与未分配入住中清洁同时进入列表/对应计数；cleaner mine 和房源跟进不扩大 | sufficient | `npm run test:daily-task-execution-stats --prefix backend` |
| Web 未分配 self-complete 标签 | `backend/scripts/tests/test_web_task_capabilities.ts` | 未分配入住中清洁保留 self-complete 语义但隐藏标签；分配后恢复 | sufficient | `npm run test:web-task-capabilities --prefix backend` |
| Web 钥匙责任参与人 | `frontend/src/lib/cleaningTaskUi.test.ts` | null 参与人不显示钥匙缺失，真实参与人显示 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/cleaningTaskUi.test.ts` |
| Mobile 权威投影与日期刷新 | `mz-cleaning-app-frontend/src/lib/dailyTaskExecutionVisibility.test.ts` | 三个管理角色严格门禁、管理 all 视图显示普通未指派线下任务、合作方 fail-closed 与日期/状态矩阵 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/dailyTaskExecutionVisibility.test.ts` |
| Mobile 列表与计数投影一致 | `mz-cleaning-app-frontend/src/lib/dailyTaskPresentation.test.ts` | 管理 all 列表与按日计数共享同一可见性边界 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/dailyTaskPresentation.test.ts` |
| Mobile 管理角色边界 | `mz-cleaning-app-frontend/src/lib/roles.test.ts` | 完整任务视图仅限三个明确管理角色 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/roles.test.ts` |
| Mobile 增量同步与日期刷新 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | 重复刷新不累加、日期桶切换不串数据，SSE/本地 patch 保持相同投影 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/workTasksStore.test.ts` |
| Web cleaning 真实映射与过滤 | `backend/scripts/tests/test_task_center_daily_projection.ts` | 无执行人周转保留并按房源/日期计一次；未分配 stayover 可见且可安排；其他非周转未分配 cleaning 仍从 board 移除 | sufficient | `npm run test:task-center-daily-projection --prefix backend` |
| Web 防御性显示 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 房源跟进审核/关闭隐藏且合法执行项保留 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/app/task-center/taskCenterDisplay.test.ts` |

### 验证策略

- 运行 Root/Mobile 权威矩阵、类型检查、Web 测试和完整质量检查；真实账号/API/设备另行验收。

### 最后验证

- **CRL：** root/CRL-20261110-002
- **Commit：** not committed
- **日期：** 2026-11-10

### 相关 CRL

- root/CRL-20261010-001：整合 MZ-021 的权威执行可见性。
- root/CRL-20261013-005 / mobile/CRL-20261013-006：MZ-033 按角色与所选日期恢复普通线下任务全状态，同时保留房源跟进 assignment-first 边界。
- root/CRL-20261103-005 / mobile/CRL-20261103-006：MZ-099 仅为管理安排面恢复未分配入住中清洁，并修正未分配标签。
- root/CRL-20261110-002（MZ-112）：补齐管理全部池内 pending-decision 入住和未分配仅改密码入住的日期/分配投影。

### 非保护范围

- 审核队列、历史记录存储、任务删除、生产数据修复和部署。

## FR-034：清洁开始超时诊断扫描必须显式启用

- **维护责任范围：** backend
- **最后审查日期：** 2026-10-04
- **状态：** active

### 业务保护规则

- `CLEANING_START_TIMEOUT_ENABLED` 未配置或不为 `true` 时，即使 `FEATURE_CLEANING_APP=true`，后端也不得注册清洁开始超时 cron、启动任务或查询 `cleaning_tasks`。
- 只有独立开关与清洁功能开关都显式为 `true` 且 PostgreSQL 可用时，才允许按 `CLEANING_START_TIMEOUT_CRON` 注册扫描；注册本身不得立即执行数据库查询。
- 显式重新启用时保留原有阈值和日志诊断语义；通知 worker、清洁同步、重试与 backfill 的注册不得随该开关一起关闭。

### 跨层适用范围

- **后端启动：** `onServerListening` 只通过独立调度模块注册该诊断扫描。
- **配置：** 新增可选 `CLEANING_START_TIMEOUT_ENABLED`；默认关闭，不要求修改数据库或部署平台才能保持关闭语义。
- **数据库：** 关闭状态不得发出该任务原有的当日 `scheduled` 清洁任务查询；本规则不改变其他合法后台任务的数据库访问。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 默认关闭、显式开启与相邻调度隔离 | `backend/scripts/tests/test_cleaning_start_timeout_schedule.ts` | 覆盖开关缺失/false 时零注册零查询、清洁功能二次门禁、显式开启后仅 cron 回调查询一次，以及其他后台调度入口仍存在 | sufficient | `npm run test:cleaning-start-timeout-schedule --prefix backend` |

### 验证策略

- 运行独立调度契约、清洁规则与清洁同步相邻回归、后端 TypeScript no-emit/隔离输出构建、Feature Registry 与 CRL 审计。
- 不连接生产数据库，不触发真实 cron，不修改 Render/Neon 配置；生产停止唤醒要在后端发布后由只读平台日志或 Neon 指标确认。

### 最后验证

- **CRL：** root/CRL-20261004-002
- **Commit：** not committed
- **日期：** 2026-10-04

### 相关 CRL

- root/CRL-20261004-002：把每 15 分钟清洁开始超时日志扫描改为独立显式开启、默认关闭。

### 非保护范围

- Mobile SSE、其他后台 worker/cron、Render 健康检查、Neon 连接池、生产发布与生产配置。

## FR-032：固定收入月度应计与月报其他收入

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-10-02
- **状态：** active

### 业务保护规则

- 固定收入必须绑定一个真实房源、使用固定金额和明确收入说明；方向创建后不可从收入改成支出或反向切换。
- 到期月份按模板生成唯一 `finance_transactions` 收入行，`kind=income`、`category=other`、`ref_type=recurring_income`；同一模板和月份不得重复入账。
- 月报按应计月份把固定收入计入对应房源的“其他收入”，不以是否已收款决定是否进入该月报；已收/未收只表示收款状态。
- 暂停只清除当前/未来未收记录，历史及已收记录保留；编辑仅同步未收记录，不覆盖已收状态和收款日期。

### 跨层适用范围

- **后端：** 复用 `recurring_payments`，以 `cashflow_type` 区分收支；收入月度实例复用 `finance_transactions`，不新增平行报表系统。
- **Web：** `/finance/recurring` 更名为“固定收支”，支持固定收入新增、查看、编辑、暂停、恢复及已收/未收操作。
- **报表：** 现有月报/年度报告的 `finance_transactions.kind='income'` 聚合继续作为“其他收入”事实来源。
- **数据库：** 显式迁移增加模板方向和收入实例的月份、到期、收款状态字段及唯一索引。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 固定收入身份、唯一引用与月报归类 | `backend/scripts/tests/test_recurring_fixed_income.ts` | 校验收入 payload、唯一模板月份引用、收入实例 upsert、已收/未收动作及年度/月报其他收入聚合契约 | sufficient | `npm run test:recurring-fixed-income --prefix backend` |
| Web 收支方向兼容 | `frontend/src/lib/recurringPaymentRules.test.ts` | 旧模板默认支出，`cashflow_type=income` 才作为固定收入 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/recurringPaymentRules.test.ts` |

### 验证策略

- 运行后端固定收入契约测试、前端规则测试、前后端 TypeScript no-emit、前端 lint 与注册表审计。
- 数据库迁移、真实月报生成及管理员浏览器交互需在确认的非生产环境另行验证；本次不连接或写入生产数据库。

### 最后验证

- **CRL：** root/CRL-20261002-004
- **Commit：** not committed
- **日期：** 2026-10-02

### 相关 CRL

- root/CRL-20261002-004：固定支出扩展为固定收支并接入月报其他收入。

### 非保护范围

- 实际银行到账对账、自动开票、邮件通知、历史收入回填、生产迁移/部署和财务口径重构。

## FR-031：年度报告房东发送状态

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-10-02
- **状态：** active

### 业务保护规则

- 每个房源和财年只有一条发送状态；“已发送”是人工确认标记，不自动发送邮件。
- 只有年度报告十二个月均完整时才可标记为已发送；恢复为未发送随时允许，并清空发送时间与操作人。
- 年度报告列表读取保持只读；发送状态缺表时列表兼容显示未发送，写入明确返回迁移未就绪，不在 GET 中建表。

### 跨层适用范围

- **后端：** 年度报告批量摘要附加发送状态，独立 PATCH 更新并写审计；显式迁移保存房源、财年、状态、时间和操作人。
- **Web：** 年度报告列表操作列显示“已发送/未发送”，确认后只切换标记；未完成报告禁止标记已发送。
- **入口：** `/finance/performance/annual` 的年度报告记录列表。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 摘要状态、缺表兼容、写权限与完整性门槛 | `backend/scripts/tests/test_annual_property_report.ts` | 校验默认未发送、批量读取投影、PATCH 权限和未完整报告阻断 | sufficient | `./node_modules/.bin/ts-node-dev --transpile-only scripts/tests/test_annual_property_report.ts`（在 `backend`） |
| Web 按钮可用性 | `frontend/src/lib/annualReport.test.ts` | 仅完整报告可从未发送切换为已发送 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/annualReport.test.ts` |

### 验证策略

- 运行年度报告后端契约、前端规则测试、前后端 TypeScript no-emit、前端 lint 与注册表审计。
- 数据库迁移、管理员浏览器点击和真实房东发送流程需另行验证；本功能不代表邮件已经发送。

### 最后验证

- **CRL：** root/CRL-20261002-006
- **Commit：** not committed
- **日期：** 2026-10-02

### 相关 CRL

- root/CRL-20261002-006：年度报告房东发送状态标记。

### 非保护范围

- 邮件生成/投递、退信追踪、发送附件归档、自动提醒、生产迁移/部署和历史发送状态回填。

## FR-027：任务中心延期检查日期不得因保存安排消失

- **维护责任范围：** backend Task Center 保存；web 任务安排页
- **最后审查日期：** 2026-09-16
- **状态：** active

### 业务保护规则

- 原任务仍为 `deferred` 时，保存排序、分组、人员或完成状态必须保留有效的 `inspection_due_date`；载荷日期为空时沿用已存日期，两者都为空时拒绝保存，不能写成 `deferred + NULL`。
- 调整检查人员或拖动延期检查卡片只改人员和位置，不自动改成同日检查；从延期改为非延期必须由任务详情的明确模式选择发起，旧式隐式模式切换请求由服务端拒绝。
- 显式转为非延期模式时才清除延期日。本规则不补录已经缺日期的历史记录。

### 跨层适用范围

- **后端：** `POST /task-center/save-board` 的 PostgreSQL 和内存保存路径在写入前使用同一日期与模式校验；失败返回稳定 400，不提交本次安排。
- **Web：** `/task-center` 的任务详情、人员行、卡片拖动和统一保存沿用原延期日；缺日期时给出提示。
- **一致性：** 延期日是服务端的持久化字段，网页前置校验不能代替服务端保护；移动端显示逻辑不在本次更改范围。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 保存接口不清空延期日 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | 内存接口验证空载荷沿用、完成后保留、无新旧日期拒绝、隐式改模式拒绝、明确改模式才清空；PostgreSQL 路径尚未集成验证 | partial | `npm run test:cleaning-inspection-merge --prefix backend` |
| 网页人员调整与日期沿用 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 延期日沿用、无日期保持待阻止状态、分配或清除检查人员仍为延期模式；真实拖放交互尚未人工验证 | partial | `npm run test --prefix frontend -- --coverage.enabled=false src/app/task-center/taskCenterDisplay.test.ts` |

### 验证策略

- **本地：** 执行两项针对性回归、前后端类型检查、frontend lint/build 和 `check:feature-registry`。
- **集成：** 仅在已确认的非生产数据库中验证 PostgreSQL 保存与事务回滚，再用管理员页面人工验证拖放、完成、刷新后的延期日。
- **发布后：** 复核生产部署版本和对应页面；本地测试不视为线上防线生效。

### 最后验证

- **CRL：** root/CRL-20260915-001
- **Commit：** not committed
- **日期：** 2026-09-16

### 相关 CRL

- root/CRL-20260915-001：任务中心延期检查日期防清空。

### 非保护范围

- 历史日期恢复、订单同步、移动端任务列表、通知、数据库 schema 和生产数据写入。

## FR-028：固定开发测试环境与生产数据库隔离

- **维护责任范围：** root development workflow / backend database guard / web and mobile local startup
- **最后审查日期：** 2026-09-14
- **状态：** active

### 业务保护规则

- `MZ-Dev-Preview` 是长期开发与验收工作区，不是发布来源；网页固定监听 3000、后端固定监听 4002、Expo/Metro 固定监听 8081。启动器只能替换来源工作区或 Preview 自己的监听进程，不能终止不相关程序。
- 开发后端必须同时满足 `APP_ENV=dev`、`DATABASE_ROLE=dev`、非 production `NODE_ENV`，并使用已登记的开发数据库身份指纹。必须存在生产数据库身份对照，当前身份与生产身份相同、缺少对照或身份漂移时一律 fail closed。
- Preview 本地配置必须关闭邮件同步、通知 worker、清洁同步/回填、提醒、后台清理和 PDF worker，并移除 R2、邮件及第三方外部凭据；页面和 API 测试不得因启动开发环境触发外部同步、通知、邮件、对象存储或生产写入。
- migration 只能在 Preview 数据库安全检查和真实连接检查通过后，以显式 `--apply` 执行。无 `--apply`、非开发环境、生产身份或未登记身份必须自动拒绝。
- Web 启动前必须从 `/health/config` 取得 `app_env=dev`、`database_role=dev`，并等待后端 readiness；网页 API 固定指向本地 4002。Mobile 开发进程必须显式使用本地 4002，不继承原移动端可能存在的远程 API 配置。
- Root 和 Mobile Preview 必须保持 detached，并使用各自 worktree 专用 `core.hooksPath`。Preview 的 `pre-commit` 和 `pre-push` 必须拒绝操作；原始工作区和独立发布候选不得继承该路径。Preview 启动前必须先验证保护仍有效。

### 跨层适用范围

- **Root：** `scripts/dev-preview-db.mjs`、`scripts/dev-preview-git-guard.mjs`、`scripts/dev-preview.mjs`、根 package scripts 和 Preview 本地忽略状态。
- **Web / backend：** 仅改变本地开发启动、数据库校验和 migration 执行方式；不改变生产部署命令或业务 API。
- **Mobile：** 仅由 Root Preview 启动器设置本地 API 与 8081；不改变移动端生产配置、EAS channel 或原生构建。
- **一致性：** 功能验收发生在提交前的固定 Preview；发布候选仍从新获取的 `origin/Dev` 单独建立并按 CRL 精确提取。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 开发/生产身份、登记指纹和外部副作用配置 | `scripts/tests/test_dev_preview_guard.mjs` | 允许独立 dev 身份；拒绝 prod app/role、生产同一身份、缺少生产对照和登记指纹漂移；生成配置移除外部凭据并关闭所有后台 worker | sufficient | `npm run test:dev-preview-guard` |
| 固定端口、来源工作区进程替换、后端环境/readiness 与本地 API | `scripts/dev-preview.mjs` | 运行时检查 3000/4002/8081 和 `/health/config`；不相关端口进程拒绝终止 | partial | `npm run dev:preview`，再核对 `lsof`、`/health/config`、网页响应和进程 cwd |
| migration 显式写入闸门与 marker | `scripts/dev-preview-db.mjs` | 无 `--apply` 或无显式 `--file` 自动拒绝；仅允许仓库 migrations 目录内、带显式事务和 marker 的 SQL | sufficient | `npm run test:dev-preview-guard`；业务 migration 另按任务授权执行 |
| Preview 防误提交/推送 | `scripts/tests/test_dev_preview_guard.mjs` | `scripts/dev-preview-git-guard.mjs` 为 Root/Mobile 配置 worktree 专用 hooks；验证 detached、hook 可执行、路径匹配，且 `pre-commit`/`pre-push` 均返回拒绝 | sufficient | `npm run dev:preview:verify-git-guard`、`npm run test:dev-preview-guard` |

### 验证策略

- **纯代码：** 运行 guard 单测、Root/Mobile typecheck/lint/test/build 和两个仓库各自 ledger audit。
- **开发环境：** 重新生成脱敏配置，连接验证、启动三端，核对端口 cwd、后端环境和网页/移动端本地 API。
- **业务写入：** 不属于固定环境基础设施验证；任何业务 migration、模拟数据和账号必须由对应任务单独授权。

### 最后验证

- **CRL：** root/CRL-20260910-003
- **Commit：** not committed
- **日期：** 2026-09-10

### 相关 CRL

- 无当前业务功能依赖；已撤回候选只保留在各仓库 Change Release Ledger 的历史清理回执中。

### 非保护范围

- Git commit/push/PR/merge、Render/Vercel 部署、EAS build/OTA、生产 migration、生产数据或真机验收。
- 任何具体业务页面、API、schema、模拟账号或测试数据。

## FR-029：费用结算资料、规则历史、周结算、供应方文件与财务付款边界

- **维护责任范围：** backend personnel settlement schema/profile/rule/calculation/claim/workflow/private-evidence/document/scheduler/notification API + web finance settlement profile/rule/claim/weekly/document page + paired mobile self-service/document/notification flow
- **最后审查日期：** 2026-10-19
- **状态：** active

### 业务保护规则

- “费用结算”是合作人员向 Homixa 提供服务的供应方应付域，不写入现有对客应收发票结构；不登记 RCTI 协议版本或接受时间。
- 费用结算网页按日常操作优先级固定显示“周结算 → 工作量反馈 → 人员与费用规则”，首次进入默认打开周结算；人员搜索和刷新操作只在人员与费用规则页显示。
- 姓名、ABN、银行资料与 Photo ID 复用现有 `users` 资料，不建立第二套可变主数据。结算档案按生效日期保存供应方/税务版本和付款方式；付款方式固定为银行转账、现金支付、外币支付或其他支付方式，既有档案和旧结算缺少该字段时兼容为银行转账。生成/提交周结算时冻结付款方式，财务确认已付款时只在银行转账方式下冻结当时的银行资料。切换到非银行方式不得清空已保存银行资料；付款前的完整收款人、BSB 和账号只对同时具备 `finance.payout` 与 `personnel_settlements.bank.manage` 的人员展示，列表、普通详情和审计不得泄露完整账号。
- ABN 与 GST 状态在网页资料保存时均可留空；空 GST 必须规范化为 `unconfirmed`，不得默认为未注册，也不得进入自动金额计算或付款。GST 状态明确区分 `unconfirmed`、`registered`、`not_registered`；只有 `registered` 必须填写 ABN，`not_registered` 可无 ABN且 GST 固定为 0。已填写 ABN 时只将空格/连字符等分隔符归一化后检查 11 位数字，不执行数学校验和，也不宣称完成 ABR、归属或 GST 官方验证。网页必须在提交前给出中文格式提示，后端仍是最终权威，不能把 `invalid_abn` 技术码直接显示给用户。
- 网页修改必须具备后端权限、填写不晚于 Melbourne 当日的生效日期和原因，并保存修改人、来源、时间及脱敏前后快照。完整银行资料由 `personnel_settlements.bank.manage` 单独控制；无该权限的管理人员只能看到脱敏值。
- “结算资料生效日期”和“费用规则生效日期”是两个独立版本边界：前者控制供应方/税务资料、人员类型、付款方式与结算开关，后者控制计费方式与单价。银行账户继续以 `users` 为唯一主资料并在有权限的管理员明确保存时立即生效，不伪装成可按日期回溯的档案字段。网页必须使用不同名称并说明各自影响范围，不能仅显示两个相同的“生效日期”。
- 网页“编辑人员结算资料”只修改打开时读取到的当前生效版本：必须回显该版本原生效日并随保存请求携带原版本边界。当前版本起始日只能保持不变或向前移动，不得向后推迟并改写原起始日至新日期之间已经归属当前版本的历史区间；未来生效的变更必须另建版本。管理员向前移动当前版本起始日时，后端必须在同一事务中合并未被 `finance_approved/paid` 锁定的重叠档案、保留审计记录并返回新的当前版本；不得把修改静默写入仍会被后续版本覆盖的历史区间。版本已被并发替换时必须返回可理解的刷新提示。显式提交的银行资料不得因为存在后续档案而跳过保存。
- 已 `finance_approved` 或 `paid` 的历史周结算不可被回溯改写；任何可能覆盖已锁定期间的档案或费用规则生效日期必须返回冲突。费用规则页面必须先读取锁定截止日，禁用无效日期并用中文说明最早可选日期；保存后继续显示刚保存版本的生效日，不能重置为当天，也不能把 `rule_effective_date_locked` 技术码直接显示给用户。若所选生效日早于已有后续版本，保存前必须明确展示该历史版本的实际截止日并说明当前版本不会改变；历史卡片可将完整规则复制到当前可写日期，但复制只能填充表单、必须再次保存，且不得删除或覆盖原历史版本。Photo ID 仅是身份合规资料，不能作为工作量证明。
- 本人移动端重复提交与当前有效结算资料完全一致的供应方、GST、付款方式和银行资料时，后端必须在同一事务内锁定并规范化比较完整业务状态，作为幂等空操作返回现有版本；不得执行历史结算锁查询、用户/档案更新或新增审计。任何真实字段变化或管理员显式移动版本边界仍必须执行既有 `finance_approved/paid` 锁定检查，不能借幂等分支绕过历史保护。
- 结算资料/费用规则写入，以及结算进入或离开 `finance_approved/paid` 的财务批准、确认付款、财务退回和作废事务，必须先按人员取得同一 advisory lock，再取得 user/profile/rule/settlement 等业务行锁；不得在持有相反顺序业务行锁后再等待人员锁。SERIALIZABLE 付款事务必须在 `BEGIN` 前用同 key 的 session lock 桥接，事务内取得 transaction advisory lock 后立即释放 session lock，避免等待期间提前固定旧快照。该 bridge 只能使用与业务 `DATABASE_URL` 身份严格匹配、显式确认 session-affine 且不含已知 transaction-pooler/proxy 标记的 `DATABASE_DIRECT_URL` 一次性物理连接；不得把 session lock 放在业务 pool 上，成功或任何锁/提交/回滚/解锁不确定路径都必须关闭连接而不能归还池。该门闩不改变业务状态机、权限或历史锁规则。
- GST 已注册或状态未确认时，每个人的费用规则必须明确选择 `exclusive_gst` 或 `inclusive_gst`；GST 未注册时网页不得提供含税/未税选择，服务端必须把口径固定为 `exclusive_gst` 且 GST 为 0。金额只以 AUD 整数分保存。一个版本可组合岗位所需的多种计算方式；不同生效日生成不重叠的历史版本，同一生效日只允许修正同一版本。普通工作人员不得读取或修改规则管理接口。
- 人员结算资料详情在具备 `personnel_settlements.rules.manage` 权限时，必须复用现有只读规则历史接口并且只展示其中的当前生效版本，包括生效期间、GST 单价口径、逐项计费方式与金额及备注；没有当前生效版本时显示明确空状态。历史版本只在专门的费用规则抽屉中展示。没有规则管理权限时不得为详情页额外请求或暴露完整单价，继续只显示资料接口已有的当前规则摘要。
- 清洁费用必须按房源 `properties.type` 精确匹配 `一房一卫`、`两房一卫`、`两房两卫`、`三房两卫`、`三房三卫`、`4房3.5卫` 六档单价；清洁规则保存时六档必须齐全且不得重复。旧的统一清洁单价不参与新周结算；任务缺少/超出支持房型或人员缺少对应房型单价时必须进入财务人工复核，禁止静默回退。房型必须写入计算快照，已发起确认、已批准或已付款的历史结算不得因此回算。
- 周期固定 Australia/Melbourne 周一至周日，网页核对工作量时的起止时间也必须转换到该业务时区显示，不能随浏览器、服务器或 CI 运行时区漂移。合作方只能提交已经结束的完整周；清洁结算按 `cleaning_tasks.cleaner_id` 的最终任务安排汇总，但只有 `checkout_clean` 退房清洁可以套用六档房型单价，自动或手工退房任务均可计入；成对生成的 `checkin_clean`、`stayover_clean` 及其他非退房类型必须排除，不要求完成状态、完成动作或照片；`cancelled/canceled` 任务必须排除，同一任务只能计一次。检查仍按当地实际提交日去重；仓管、补贴、加班、上新房和编外反馈在合作方提交整周时，已审核项采用财务核定值，仍为 `submitted` 的项采用合作方请求的工时、数量或最终金额一并进入提交快照。缺档案、缺规则、GST 未确认或检查执行人冲突时仍允许本人先提交单条工作量反馈，但整周总额无法完整计算时不得提交周结算；系统必须明确列出阻断原因，不能猜测金额。
- `GET /finance/settlements/preview` 始终只读，不创建批次、发票、支出、通知或付款。应用运行时不得自动执行 migration；固定 Preview 开发库 migration 必须经独立明确授权执行。
- 周结算不再由财务批量生成或发起本人确认；网页不得显示“生成 / 重算所选周”“批量生成与发起记录”或单行“发起确认”。历史 `/weekly/generate`、`/weekly/run` 与单行发起接口返回 410，后台周任务只保留兼容运行记录且不得创建结算或发送确认通知。
- 工作量反馈只能由本人创建、修改和提交。移动端普通反馈必须先按 `service_date` 读取本人当天主动反馈合同，仓管、加班、补贴、上新房、编外合作和其他费用始终可选；是否已经配置费用规则只能改变采用的计算口径和提示，不能阻止本人先提交。服务端在新建、修改与提交草稿时必须再次核对六类允许项，旧客户端或手工请求不得绕过。清洁、检查、周固定及试工不进入自助反馈入口，历史试工记录只读。多个编外计费项按规则优先级只显示一个业务选项，底层按次/按天/按小时口径由已配置规则锁定；未配置时默认收工作量并进入公司核对。按小时只收开始/结束时间，金额类只收金额，按次类收工作量，上新房另须房源编号。规则已配置且本人 GST 状态明确时，本人可通过只读预估接口看到当天生效单价、含/未含 GST 口径和预计总额；预估必须复用正式结算的整数分与 GST 拆分算法，不能由移动端另算，接口失败或规则未配置不得阻止提交单条反馈，正式金额仍以公司核对为准。网页公司核对也必须调用同一权威算法，先展示反馈内容、证明材料和预计计入金额，只允许核对当前计费口径需要的工时、数量、天数或直接金额；按规则计费的类型禁止手填金额，确认时服务端必须再次计算并拒绝不可计算的反馈。财务确认计入时必须按人员、日期、类型、房源/任务、起止时间、工时/数量/金额和说明识别完全相同的业务反馈；即使客户端请求 ID 不同，相同内容也只能有一条进入 `approved`，并发确认必须串行保护；不同起止时间等可区分的真实工作仍可分别确认。除上新房照片为选填外，其余反馈提交与确认计入都必须已有稳定 evidence 关联。请合作方补充资料与本次不纳入结算必须填写原因；本人初次提交周工作量时，`submitted` 反馈必须按合作方请求值进入同一冻结明细和确认总额，财务随后在普通反馈页逐条核对。全部核对完成后，若财务结果与合作方冻结的项目、工时/数量/金额及总额完全一致，可直接确认付款；任何批准调整或不纳入导致的差异都必须先使用“重算并退回确认”按财务核定结果重建结算，合作方再次确认后才可付款。`awaiting_confirmation/finance_approved/paid` 阶段继续锁定普通确认计入。本人可从单一“工作内容或金额有疑问”入口选择“补充工作或费用”或“现有结算需要核对”；前者必须把 claim 提交和结算转为 `disputed` 放在同一事务，失败时不得清理本地草稿或留下半成功状态；后者仅提交对既有结算的说明。进入 `disputed` 后，费用规则管理人员或财务付款人员必须能查看反馈日期、类型、工作量、金额、说明和证明照片，并直接确认计入或标记本次不纳入；待公司核对、需要补充资料或已确认但未计入的反馈处理完前不得重新发起。确认计入必须在同一事务中按工作日期的生效费用规则与 GST 口径生成结算明细并重算 Subtotal/GST/Total，重复确认不得重复入账；不能把正常补充内容变成人工财务补差。claim 和媒体使用客户端稳定 ID 保证重试幂等；最多 5 张本地草稿，单张服务端上限 10 MB，服务端统一规范化为 JPEG。上传失败保留本地草稿并可重试，只有完整业务提交成功后才清理本地临时文件。
- 自 `root/CRL-20261002-001` 起，上一条中的“其他费用始终可选”“六类允许项”及金额类依赖费用规则的旧描述由本条覆盖：服务端新建合同只返回仓管、加班、通用补贴、上新房、编外合作五类，移动端不得再显示新的“其他费用”入口；通用补贴不列举停车费、油费、雨补等具体项目，本人必须填写补贴内容、最终总额和证明，财务可调整金额并决定确认计入、退回补充或本次不纳入。`subsidy_amount` 以及只为历史记录兼容保留的 `custom_amount` 均不需要费用规则或规则项；只需要工作日期有效的结算资料和明确 GST 状态。填写/核对金额视为最终含税总额：已注册 GST 从总额内拆分，未注册 GST 的税额为 0，GST 未确认仍不可自动计算。周结算直接使用财务核对后的金额并保留空 `rule_id/rule_item_id`，不得因缺费用规则阻断；历史 `custom_amount` 仍可查看、修改待补充记录并由财务审核，但创建新记录必须拒绝该类型。
- 上新房继续复用历史 `new_property_task` 类型标识和报表分类，但计价口径统一为每小时：本人必须提交房源编号与开始/结束时间，服务端保存权威整数分钟且不再写入默认数量；本人预估、公司核对与周结算都按 `分钟 ÷ 60 × 小时单价` 使用同一权威整数分/GST 算法。已锁定结算快照不回算；缺少工时的旧待处理记录不得把历史数量静默当成小时数。
- 移动端本人工作量列表、周结算列表和周提交预览 GET 必须兼容 React Native `cache: no-store` 自动追加的 `_` 缓存参数；该参数只能作为受长度限制的传输标记忽略，其他未知查询字段仍必须被 strict Schema 拒绝，不能借此放宽人员范围或搜索权限。周提交 POST 必须使用独立严格 Body Schema，不得因 GET 兼容参数而接受 `_`。本人初次提交前必须先取得包含基础工作、已审核反馈和仍待财务审核反馈的安全行项明细与完整总额；待审核反馈采用本人请求值并明确标识为已经进入本次确认总额。预览返回基于周期、金额、行项和阻断项生成的 `confirmation_token`，提交时必须携带该标识；存在无法自动计算的来源时不得进入总额确认。服务端在同一提交事务中重新计算并校验标识，明细或金额变化时拒绝旧预览，不能在用户核对后静默换成另一份结算内容。
- 自 `root/CRL-20261011-003` 起，上一条“存在无法自动计算的来源时不得进入总额确认”的旧边界由本条覆盖：仓管、加班、通用补贴、上新房和编外合作五类本人反馈都必须进入周提交口径。可计价项目继续冻结 Subtotal/GST/Total；缺费用规则、缺有效资料、GST 未确认等项目必须连同工作日期、类型、说明和具体原因冻结为 `pending_pricing_items`，明确标记“待计价”，不得静默遗漏或按 `$0` 合并。本人可以先提交工作明细与已计小计，但财务不能核准或付款；资料/单价补齐且逐条核对后，财务必须按新快照重算并退回本人重新确认完整总额。周内仍有 `draft/returned` 反馈时初次周提交继续阻断，避免未完成草稿被误当作已包含。
- `submitted` 反馈现在允许本人修正，状态仍保持 `submitted` 并要求携带读取到的 RFC3339 `updated_at` 版本；相同内容的丢响应重试必须幂等，版本已变化且内容不同必须冲突，不得覆盖另一设备的新内容。工作日期变化时原周和目标周都要按 Australia/Melbourne 周一至周日重新判定，并以固定顺序取得与周提交相同的周级事务锁；受影响的 `draft/awaiting_confirmation/confirmed/disputed` 未付款结算必须保留审计后作废并允许本人重新提交，`finance_approved/paid` 任一相关周必须拒绝修改。已确认/已付款金额、付款状态、PDF 和公司费用不得被回溯改写。
- 工作量证明属于财务私有媒体。列表/详情不得返回 evidence `storage_key` 或原始对象地址；本人只能通过精确 claim/evidence 关联的认证路由读取自己的证明，网页仅由 `personnel_settlements.profiles.view` 权限读取。网页跨源图片 GET 只发送既有 bearer `Authorization`，不得自行添加会超出现有 CORS allow-list 的 `Cache-Control` 或 `Pragma` 请求头；浏览器继续使用 `cache: no-store`，服务端响应继续使用 `private, no-store`，不得以修复读取为由放宽鉴权或公开存储。新的 R2 关联必须保存 `r2://<storage-namespace>/mzapp/personnel-claims/...` 稳定引用并在上传后通过既有 HEAD 大小/类型校验，历史已记录的 `mzapp/personnel-claims/...` 裸 key 继续只读兼容；错误命名空间或不支持的引用失败关闭。已授权对象不存在返回 404，存储配置、凭据或读取服务不可用返回 503，网页必须分别显示无权限、文件不存在和存储暂不可用，不能全部压成“照片读取失败”。开发环境本地回退文件位于非静态私有目录，不经 `/uploads` 暴露；Photo ID 仍不得复用为工作量证明。
- 本人通过只读预览一次性核对上一完整周的基础工作、已提交反馈、Subtotal、GST 与应付总额并主动提交；初次提交直接进入 `confirmed`（界面显示“待财务核对”）且重复提交幂等，不发送“请确认”通知。财务必须先完成所有反馈核对；若核定后的冻结项目和总额与合作方提交快照完全一致，则无需合作方再次确认，但必须由具备 `finance.payout` 的人员点击“确认已核对”，进入 `finance_approved`（界面显示“财务已核对／待付款”）并冻结核对人和核对时间；只有该状态才可在线下完成付款后点击“确认已付款”，进入 `paid` 并生成清洁支出。若任一反馈被调整或不纳入，服务端必须阻止核对完成和付款，网页展示合作方提交值、财务核定值和差额，财务填写原因后使用“重算并退回确认”进入 `awaiting_confirmation`；本人确认新金额后重新进入“待财务核对”。普通流程不得再显示“重新打开”；仅对已有合作方提交快照的历史草稿保留同一重算退回恢复能力。作废只用于异常结算且必须明确为“作废并允许合作方重新提交”：作废记录和审计保留，尚未付款的公司费用同步作废；本人预览把该周重新视为 `not_submitted`，重新提交时复用同一周唯一结算记录、重建权威明细和金额并清空旧财务/付款状态，不能留下只有“详情”而无法继续的终态。
- 财务退回再次确认前，该人员当周不得存在 `draft/submitted/returned` 反馈，且不得有无法自动计算的来源。退回通知收件人只能是结算行的 `user_id`，Inbox、badge 与 push queue 使用同一个最终收件人和稳定 `event_id`；同一退回版本重试必须复用去重键，后续再次退回必须使用新版本键。初次本人提交不发该通知，角色、可配置群组、额外人员或历史经办人不得扩大收件范围。移动端通知点击必须进入“我 → 费用结算”。
- 待确认文件只能标记为 `Weekly Settlement Draft` 和 `NOT A TAX INVOICE`。本人确认工作量及金额后，GST 已注册人员生成 `Tax Invoice`；GST 未注册人员生成普通 `Invoice` 且 GST 必须为 0；不生成或记录 RCTI。文件由 Homixa 代表供应方根据冻结周结算记录准备，并按本人确认和付款状态保留不可变历史版本；历史 `finance_approved` 文件继续可读。财务管理端可继续核对历史文件，但本人详情接口只能返回与当前结算状态一致的最新一份；当前状态尚未生成文件时必须返回空列表，禁止回退显示旧状态或同状态旧版本 PDF。
- 供应方文件必须包含双方名称、付款方 ABN/地址、服务期间、状态和周 Subtotal/GST/Total；供应方 ABN 仅在已填写时展示，GST 已注册仍必须有 ABN，GST 未注册文件可不显示供应方 ABN。主表固定为 Date/Description/Total，并按 `service_date` 每天一行：当天 Cleaning 使用锁定快照房号合并，补贴、加班、仓管、上新房、试工、编外、其他和财务调整一并进入当天 Description，右侧金额必须等于当天全部锁定行的总额。逐项工作量、单价、房型、GST 和来源仍完整保存在锁定结算行/API 供财务核对，不在 PDF 主表重复展开；财务调整的 GST 仍必须为 0。模板版本必须参与文档来源哈希，以保留旧文件且让新布局生成不可变新版本。只有 `paid` 文件显示付款去向，且必须来自确认付款时冻结的 `payment_destination_snapshot`：银行转账显示收款账户名、格式化 BSB 和账号尾号 4 位，现金、外币与其他方式只显示付款方式；未付款文件不得预先显示去向，历史已付款记录缺少冻结快照时明确显示“未记录”，不得读取人员当前银行资料补写历史。完整银行账号、原始快照字段名和对象 `storage_key` 不得进入 PDF 或 API 列表，文件字节只能通过本人或有权限管理人员的认证路由读取。
- 财务核对和付款必须分为两个可审计动作。“确认已核对”只允许 `confirmed → finance_approved`，要求 `finance.payout` 权限、全部反馈已处理、财务核定快照与合作方提交内容完全一致且无计算阻断；该动作记录核对人和核对时间，不读取完整银行账号、不登记付款、不写公司支出。“确认已付款”只允许从 `finance_approved` 进入，操作人必须同时具备 `finance.payout` 与 `personnel_settlements.bank.manage`；界面显示服务端结算总额和冻结付款方式，只有银行转账显示并要求收款人、BSB 和完整账号，现金、外币和其他方式不得因缺银行资料阻断。所有周结算与公司费用继续以 AUD 记账，外币支付仅记录付款方式，不在本功能保存币种或汇率。确认付款后在同一数据库事务中把结算标记为 `paid`、保留原核对人/核对时间、冻结付款目标快照，并幂等写入唯一一条已付款 `company_expenses`；系统不调用银行 API。新付款只填写和保存付款日期，不要求或写入银行转账编号；数据库旧字段与历史值仅为兼容保留。相同金额与日期的重复确认必须幂等；人工覆盖过的公司费用不得自动改写，已付款结算不可调整、重新打开或作废。PDF 生成失败只能返回可重试警告，不得把已成功的付款事务误报为失败。
- 人员周结算生成的公司费用顶层统一归入“清洁支出”，包括清洁、检查、仓管、试工、编外合作、补贴、加班、上新房、固定合作费用和其他调整；历史人员结算即使原分类为 `operations` 也必须在报表中归一化为“清洁支出”。公司营收报表在该顶层合计下保留内部构成，补贴、试工、编外合作等可分开统计；内部拆分之和必须与清洁支出金额一致，不得重复计入总支出。无公司支出查看权限的账号不得取得该内部构成；该自动费用不能从通用公司费用 CRUD 修改或删除。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| additive migration、九张表、付款方式字段/默认值、GST 三态、资料审计、稳定媒体引用、付款快照、marker 顺序和无 runtime DDL | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 静态验证 schema owner、付款方式 migration/readiness、路由挂载、资料本人/管理员端点及既有档案默认银行转账 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| ABN 仅 11 位格式校验、GST 含税/未税整数分、周周期、退房清洁最终安排去重/取消与非退房类型排除、六档房型精确匹配/禁用旧统一单价、检查按真实提交日、仓管与上新房按分钟及人工复核 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 纯函数与内存 executor 覆盖普通 assigned 退房安排计费、同任务去重、`cancelled/canceled` 均不计、配对 `checkin_clean` 和 `stayover_clean` 均不计、完成审计不重复计费、六档逐一选价、上新房 120 分钟按 2 小时计价、缺房型告警和旧统一单价不回退 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| 财务菜单精确命名与专用可见权限 | `frontend/src/lib/adminNavigation.test.ts` | 仅具备费用结算菜单权限时出现 `/finance/settlements` | sufficient | `npm run test --prefix frontend -- --run src/lib/adminNavigation.test.ts --coverage.enabled=false` |
| schema 未初始化时不重复弹 toast、不暴露技术错误 | `frontend/src/app/finance/settlements/settlementPageState.test.ts` | marker 未就绪映射为单一页面内初始化状态；未知错误使用通用安全文案 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/settlementPageState.test.ts --coverage.enabled=false` |
| 网页可选 ABN/GST、付款方式及两类生效日期区分 | `frontend/src/app/finance/settlements/personnelProfileUi.test.ts` | ABN 可留空、已注册 GST 条件式要求 11 位 ABN、GST 可清空为未确认、四种付款方式中文标签、银行资料条件式展示，以及结算资料与费用规则日期的独立名称和用途说明 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/personnelProfileUi.test.ts --coverage.enabled=false` |
| 当前结算资料版本编辑、日期移动与银行主资料保存 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 纯函数覆盖 `2026-09-30` 当前版本向前移动到已有/不存在的 `2026-09-01` 边界、吸收重叠版本、修正前一版本截止日和拒绝过期版本；源码合同固定审计重挂、重叠档案删除、当前编辑时更新 `users` | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| 本人资料重复提交幂等与历史结算锁边界 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 完整规范化业务状态相同才允许在锁查询前返回；银行账号即使尾号相同但完整号码变化仍视为真实修改；GST 生效日变化不走空操作；源码合同固定空操作位于 `profile_effective_date_locked` 查询之前 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| 资料/规则写入人员门闩顺序 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 固定 profile/rule save 均在任何 user/profile/rule 行锁前取得同一人员 advisory lock，同时保留 no-op 与历史锁查询顺序 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| 财务锁状态转换与 SERIALIZABLE bridge | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 固定批准、付款、退回和作废的 advisory-first 顺序；验证 direct URL/业务库身份匹配、session-affinity 确认、pooler/proxy 拒绝、一次性连接顺序，以及 lock/unlock/commit/rollback 失败后关闭连接 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 人员资料与财务状态真实并发及死锁回归 | `backend/scripts/tests/test_personnel_settlement_profile_lock_sql_integration.ts` | 隔离 SQL 测试覆盖 save-first、approve-first、SERIALIZABLE 付款快照与交错行锁无死锁；执行前拒绝 `NODE_ENV=production`、未登记测试库指纹、缺生产库身份指纹、测试/生产身份相同及 pooler/proxy 目标 | sufficient | `MZ_PROFILE_LOCK_TEST_DATABASE_URL=<ephemeral non-production DB> MZ_PROFILE_LOCK_TEST_DATABASE_FINGERPRINT=<approved test identity SHA-256> MZ_PROFILE_LOCK_TEST_PRODUCTION_DATABASE_FINGERPRINT=<production identity SHA-256> MZ_PROFILE_LOCK_TEST_WRITE=1 MZ_PROFILE_LOCK_TEST_CONFIRM_EPHEMERAL=1 npm run test:personnel-settlement-profile-lock:sql --prefix backend` |
| 网页当前资料日期回显、版本边界与保存结果 | `frontend/src/app/finance/settlements/personnelProfileUi.test.ts` | 固定回显当前日期、提交原版本边界、立即生效银行说明、保存后实际当前日期及并发冲突中文提示 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/personnelProfileUi.test.ts --coverage.enabled=false` |
| 人员详情当前费用规则展示与权限边界 | `frontend/src/app/finance/settlements/personnelProfileUi.test.ts` | 只有 `canManageRules` 的详情读取既有规则历史端点并筛选 `is_current`；页面只显示当前版本的生效期间、GST 口径和逐项单价，不重复历史版本且不扩大后端规则管理权限；真实页面另验证无当前版本空状态 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/personnelProfileUi.test.ts src/app/finance/settlements/feeRuleUi.test.ts --coverage.enabled=false` |
| 网页费用结算标签优先级与默认页 | `frontend/src/app/finance/settlements/personnelProfileUi.test.ts` | 首次进入默认打开周结算，标签顺序固定为周结算、工作量反馈、人员与费用规则 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/personnelProfileUi.test.ts --coverage.enabled=false` |
| 每人规则字段、清洁六档完整性/唯一性/优先级、整数分、重复范围、权限路由、事务锁、生效版本切分及历史锁定边界 | `backend/scripts/tests/test_personnel_settlement_phase2.ts` | 合同测试覆盖六档条件写入、缺档/重复/旧统一单价拒绝；锁定截止日换算下一可用日期、约束只读路由、保存后日期回显、历史复制入口、历史保存确认和日期禁用合同 | sufficient | `npm run test:personnel-settlement-phase2 --prefix backend` |
| 网页清洁六档表格、AUD 元/分转换、GST 条件口径和历史 Drawer | `frontend/src/app/finance/settlements/feeRuleUi.test.ts` | 六档初始化、缺档/重复校验、房型标签、上新房明确显示“每小时”、非清洁规则唯一性；GST 未注册时隐藏含/未含选择并固定 GST 0 口径；以及较早生效日的准确历史区间提示和安全复制目标日期 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/feeRuleUi.test.ts --coverage.enabled=false` |
| claim 校验、本人/公司核对金额预估、补充内容原子提交、重新核对状态机、财务闭环、付款方式条件资料、权限路由、行锁/事务与公司费用幂等 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 纯函数与源码合同覆盖 `$35/小时 × 70 分钟` 在含 GST 注册口径下得到未税 `$37.12`、GST `$3.71`、总额 `$40.83`，公司核对 50 分钟得到未税 `$26.52`、GST `$2.65`、总额 `$29.17`；覆盖四种付款方式冻结、只有银行转账要求银行资料、非银行方式仍以 AUD 记账，以及 claim 提交、重新核对、本人确认后必须先进入 `finance_approved` 才可确认已付款、金额锁定、付款日期、权限、幂等和非法状态流转 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 不同请求 ID 的相同工作量反馈不得重复批准 | `backend/scripts/tests/test_personnel_settlement_claim_dedup.ts` | 相同业务字段生成相同指纹并在事务 advisory lock 后拒绝已批准重复项；不同起止时间生成不同指纹并保持可分别确认 | sufficient | `npm run test:personnel-settlement-claim-dedup --prefix backend` |
| 移动端本人列表/周提交预览兼容 `_` 缓存参数且保持提交边界 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 实际 Schema 覆盖工作量列表、周结算列表和周提交预览 GET 的 `_` 参数，断言额外查询字段继续失败，并断言周提交 POST Body 拒绝 `_` | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 本人周提交待审核反馈金额 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 权威预览把 `submitted` 反馈按请求工时、数量或最终金额计入完整总额；`$13.68` 补贴按 GST 拆分进入冻结快照并保留待审核来源计数 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| 五类反馈、日期归周与待计价保留 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 内存 executor 覆盖仓管/加班/补贴/上新房/编外五类同周计价，固定 `2026-09-28` 与 `2026-10-03` 均归 `2026-09-28–2026-10-04`；缺规则、缺档案、GST 未确认保留日期/类型/说明/原因且形成 partial 快照；Phase 3 同步固定 partial 快照与付款门禁 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend`；`npm run test:personnel-settlement-phase3 --prefix backend` |
| 待核对反馈修正、并发和已付款保护 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 纯决策与源码合同覆盖 `submitted` 可编辑、版本必填、陈旧版本冲突、丢响应相同内容幂等、跨周失效审计、`finance_approved/paid` 拒绝修改、草稿/退回反馈阻断周提交及待计价不可直接付款 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 本人周提交两步核对快照与财务差异 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 生成 64 位确认标识，无法完整计算或缺少标识时拒绝提交；财务核定快照相同时只能先确认已核对，项目或金额变化必须重算退回确认，未进入 `finance_approved` 不得确认已付款 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 作废周重新提交状态与资料清理 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | `void` 周重新返回可提交预览；本人重新提交时重建同周明细、清理旧财务/付款字段并写专用审计动作 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 网页作废后续说明 | `frontend/src/app/finance/settlements/settlementWorkflowUi.test.ts` | 作废动作明确为“作废并允许重提”，并告知财务合作方随后可在移动端重新提交 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/settlementWorkflowUi.test.ts --coverage.enabled=false` |
| 本人主动反馈类型与上新房照片例外 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 无对应费用规则仍返回六类主动反馈；已配置项采用规则口径；清洁/试工继续排除，options 查询保持 strict Schema；上新房要求房源和有效起止时间、保存整数分钟、不写默认数量，并按 150 分钟 × 小时单价预估且不要求 evidence | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 通用补贴直填金额与历史金额记录兼容 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | Phase 1 与 Phase 3 合同覆盖新建 options 排除 `custom_amount`、补贴无规则仍可预估/财务审核/进入周结算；`$13.68` 作为最终总额在已注册 GST 档案下拆为未税 `$12.44` + GST `$1.24`，未注册 GST 保持 `$13.68` + GST `$0`；无规则人员的已批准补贴不产生缺规则告警且快照规则 ID 为空。配套移动端页面测试覆盖新建只显示通用补贴、不列举具体补贴、不显示“其他费用”，周结算补充不额外加 GST | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend && npm run test:personnel-settlement-phase3 --prefix backend`；paired mobile `npm test -- --runInBand src/screens/me/PersonnelSettlementScreen.test.tsx` |
| 移动端主动反馈、动态字段与本人预估金额 | `mz-cleaning-app-frontend/src/screens/me/PersonnelSettlementScreen.test.tsx` | 未配置费用规则仍显示六类业务选项且无试工；金额/时间/数量字段随类型切换，上新房显示起止时间与“小时 + 分钟”、隐藏工作量且无照片可提交；已配置 `$35/小时`、70 分钟、含 GST 时展示 `$40.83` 和 GST `$3.71` | sufficient | paired mobile `npm run test -- --runInBand src/screens/me/PersonnelSettlementScreen.test.tsx` |
| 清洁/检查/仓管/混合岗位完整周闭环 | `backend/scripts/tests/test_personnel_settlement_phase3_integration.ts` | 固定 Preview 合成数据覆盖提交、退回、确认计入、拒绝、生成、本人确认、异议、补充内容自动入账、按当前金额重新发起、`confirmed → finance_approved → paid`、核对人与付款人分离保留、不保存转账编号、唯一清洁支出、重复确认、期间锁定与精确清理 | sufficient | `npm run test:personnel-settlement-phase3:integration --prefix backend`（仅 Preview 开发库） |
| 异议窗口申报金额、内容、私有照片与财务审核衔接合同 | `backend/scripts/tests/test_personnel_settlement_phase3.ts` | 验证周详情不返回 raw storage key、窗口复用认证 Blob、财务审核权限、有异议锁例外和未处理申报提交门禁 | sufficient | `npm run test:personnel-settlement-phase3 --prefix backend` |
| 异议期间补充申报的数据库闭环 | `backend/scripts/tests/test_personnel_settlement_phase3_integration.ts` | 固定 Preview 合成数据验证本周申报/evidence 元数据进入详情；批准后按费用规则写入唯一明细，非 GST 的 $250 + $10 自动变为 $260，已注册 GST 的 $220 + $35 自动拆分为 $235 未税 + $23.50 GST，财务补差均保持 $0，重复批准不重复入账 | sufficient | `npm run test:personnel-settlement-phase3:integration --prefix backend`（仅已验证 Preview 开发库） |
| 网页周选择、时长、状态、权限动作与异议自动汇总提示 | `frontend/src/app/finance/settlements/settlementWorkflowUi.test.ts` | 周一归一化、上一完整周、AUD、Melbourne 时间、管理/财务/银行权限，以及“确认已核对”只在 `confirmed` 对财务可见、“确认已付款”只在 `finance_approved` 对财务+银行权限可见；付款仍只填日期且不显示转账编号或付款金额编辑 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/settlementWorkflowUi.test.ts --coverage.enabled=false` |
| 清洁支出顶层分类、内部构成与不重复计费 | `backend/scripts/tests/test_company_revenue_report.ts` | 历史 `operations` 人员结算归一为清洁支出；清洁、补贴、试工分开汇总，试工多种计价口径合并；内部构成之和等于顶层支出，自动费用不可编辑 | sufficient | `npm run test:company-revenue-report --prefix backend` |
| 本人申报、稳定 ID 与私有证明路由合同 | `backend/scripts/tests/test_personnel_settlement_phase4.ts` | 源码合同覆盖稳定 ID、上传限制、本人/管理读取权限、raw key 隐藏和安全响应 | sufficient | `npm run test:personnel-settlement-phase4 --prefix backend` |
| 工作量证明存储身份与读取失败分流 | `backend/scripts/tests/test_personnel_claim_evidence_storage.ts` | 新 R2 命名空间引用、旧裸 key 兼容、错误命名空间拒绝、上传 HEAD 校验，以及对象不存在与存储不可用分流 | sufficient | `npm run test:personnel-claim-evidence-storage --prefix backend` |
| 私有证明关联、授权读取与提交闭环 | `backend/scripts/tests/test_personnel_settlement_phase4_integration.ts` | 固定 Preview 隔离数据覆盖申报/媒体幂等、JPEG 规范化、本人读取、他人拒绝、提交后禁止新增证明及精确清理 | sufficient | `npm run test:personnel-settlement-phase4:integration --prefix backend`（仅已验证 Preview 开发库，R2 显式关闭） |
| 网页证明鉴权 CORS、无缓存、Blob 生命周期与错误原因 | `frontend/src/app/finance/settlements/claimEvidenceImage.test.ts` | 仅使用权限 API 和 bearer `Authorization` 下载证明，不发送 `Cache-Control`/`Pragma` 请求头；保留浏览器 `cache: no-store`，生成并释放临时 object URL，支持失败后重试；401/403/404/503、空响应和其他读取失败显示各自安全文案 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/claimEvidenceImage.test.ts --coverage.enabled=false --cache=false` |
| 周一上一完整周、scheduler 默认关闭、人工/定时入口和通知合同 | `backend/scripts/tests/test_personnel_settlement_phase5.ts` | 纯函数/静态合同覆盖上一完整周、事务锁源码、路由、单收件人和稳定 event ID | sufficient | `npm run test:personnel-settlement-phase5 --prefix backend` |
| 全局锁、运行记录、待处理申报门禁、精确本人通知和分轮次稳定去重 | `backend/scripts/tests/test_personnel_settlement_phase5_integration.ts` | 固定 Preview 覆盖事务级锁竞争、`partial/succeeded/skipped`、异议金额修改、重新发起、每轮单收件人 Inbox/Queue 稳定 event ID、新版 PDF 和精确清理 | sufficient | `npm run test:personnel-settlement-phase5:integration --prefix backend`（仅已登记 Preview 开发库） |
| 草稿、GST/非 GST、可选供应方 ABN、本人当前文件、按日发票汇总、财务调整、付款去向和私有下载合同 | `backend/scripts/tests/test_personnel_settlement_phase5.ts` | Tax Invoice/Invoice 名称、已注册 GST 必须有 ABN、未注册 GST 可无 ABN且 GST 为 0、本人详情只选当前状态最高版本、七日三列表格、同日混合费用、周总额、模板来源哈希；只有 paid 文件按冻结快照显示付款方式，银行仅显示账户名/BSB/尾号 4 位，非银行不显示账户，缺快照不读取当前资料；raw key 与完整账号隐藏 | sufficient | `npm run test:personnel-settlement-phase5 --prefix backend` |
| 不可变文件历史、认证下载和付款文件集成 | `backend/scripts/tests/test_personnel_settlement_phase5_integration.ts` | 当前最新与管理端历史状态版本、owner/admin 下载、non-owner 404、确认已核对后才可确认已付款、已付款清洁支出和单页 A4 视觉检查 | sufficient | `npm run test:personnel-settlement-phase5:integration --prefix backend`（R2 显式关闭） |
| 网页财务差异门禁和历史草稿恢复 | `frontend/src/app/finance/settlements/settlementWorkflowUi.test.ts` | 财务核定快照一致时显示“确认已核对”并进入“财务已核对／待付款”；项目、工时/数量、金额或总额变化时阻止核对完成并只允许“重算并退回确认”；普通周表移除“重新打开”，历史合作方草稿保留差异恢复入口 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/settlementWorkflowUi.test.ts --coverage.enabled=false` |
| 合作方先提交、财务后核对及文件历史合同 | `frontend/src/app/finance/settlements/phase5Ui.test.ts` | 网页移除生成、批量运行、发起确认和普通“重新打开”入口，保留按差异退回确认、确认已核对、确认已付款、PDF 入口及鉴权下载合同 | sufficient | `npm run test --prefix frontend -- --run src/app/finance/settlements/phase5Ui.test.ts --coverage.enabled=false` |
| 网页真实周表和运行记录 | `backend/scripts/tests/test_personnel_settlement_phase5_integration.ts` | port 3000 Chromium 显示两名人员、GST 金额、待确认状态与三类 job result，无费用结算请求错误 | sufficient | `npm run test:personnel-settlement-phase5:integration --prefix backend` |
| 移动端反馈草稿与证明重试 | `mz-cleaning-app-frontend/src/lib/personnelClaimDraft.test.ts` | 用户隔离草稿、上传中断恢复、稳定 ID、5 张上限与成功提交后清理 | sufficient | paired mobile `npm run test -- --runInBand src/lib/personnelClaimDraft.test.ts` |
| 移动端周金额确认与当前文件读取 | `mz-cleaning-app-frontend/src/screens/me/PersonnelSettlementScreen.test.tsx` | 本人周结算、同状态多版本只显示最新版、旧状态不回退、精确确认文案、认证 PDF 下载和系统分享 | sufficient | paired mobile `npm run test -- --runInBand src/screens/me/PersonnelSettlementScreen.test.tsx` |
| 移动端费用结算通知展示与跳转动作 | `mz-cleaning-app-frontend/src/lib/personnelSettlementNotification.test.ts` | 通知周期间、确认语义及 `open_personnel_settlement` 动作识别 | sufficient | paired mobile `npm run test -- --runInBand src/lib/personnelSettlementNotification.test.ts` |

### 验证策略

- **本地：** 后端 Phase 1–5 合同（含清洁六档房型计算）、isolated build/PDF render、网页 lint/test/isolated build、Feature Registry 与 ledger audit；固定 Preview 核对页面/API/Metro 可用性。PDF 使用虚构资料并在检查后清理。
- **非生产数据库：** 固定 Preview 开发库安全闸门、Phase 1/5 migration、marker/11 张费用结算表/现有角色授权、资料/GST/规则历史、Phase 3 周闭环、Phase 4 私有证明及 Phase 5 job/通知/PDF/付款均已用隔离合成数据验证并精确清理；R2、push provider、外部银行和生产服务保持关闭。
- **跨仓库：** 移动端资料、反馈、本人确认、认证文件客户端及通知动作已完成源码/单元/TypeScript/lint/export；配套 Root 真实 API 已验证本人列表/详情/确认/文件、non-owner 404 与通知数据合同。仍无真实 push 点击、设备 PDF Share、OTA、真机或生产验证。

### 最后验证

- **CRL：** root/CRL-20261002-001, root/CRL-20261002-002, root/CRL-20261003-002, root/CRL-20261003-003, root/CRL-20261005-003, root/CRL-20261011-002, root/CRL-20261011-003, root/CRL-20261019-001
- **Commit：** not committed
- **日期：** 2026-10-19

### 相关 CRL

- root/CRL-20261019-001：本人移动端未修改结算字段时，重复提交作为后端幂等空操作返回，不被历史结算锁误拦截；真实结算资料变更继续受锁保护。
- root/CRL-20261011-002：移除网页工作量证明 GET 中多余的 `Cache-Control`/`Pragma` 请求头，保留 bearer 鉴权、浏览器 no-store 与服务端私有 no-store 响应语义。
- root/CRL-20261005-003：已付款结算 PDF 使用冻结付款快照显示付款方式；银行转账显示账户名、BSB 与账号尾号 4 位，不泄露完整账号。
- root/CRL-20261002-001：通用补贴改为直接填写最终总额，财务决定是否计入且无需费用规则。
- root/CRL-20261002-002：当前人员结算资料修改回显原生效日，向前移动时合并未锁定重叠版本，并确保银行主资料真实保存。
- root/CRL-20261003-002：工作量证明采用稳定存储命名空间，并区分权限、对象缺失与存储不可用。
- root/CRL-20261003-003：合作方一次确认基础工作、补贴和周总额；财务核定无差异时先确认已核对并进入待付款，有差异时才重算并退回再次确认；异常作废后允许合作方重提。
- root/CRL-20260910-002：费用结算 Phase 1 后端资料复用、GST 版本、网页资料维护与只读周预览。
- root/CRL-20260910-004：费用结算 Phase 2 每人自定义费用规则、单价、GST 口径、生效日期与规则历史。
- root/CRL-20260911-001：费用结算 Phase 3 申报审核、周结算确认、财务批准、公司费用和外部转账登记。
- root/CRL-20260911-002：费用结算 Phase 4 本人申报/证明 API、私有证明读取和网页安全预览。
- root/CRL-20260911-003：费用结算 Phase 5 周任务、运行记录、精确通知和供应方 PDF 历史。
- root/CRL-20260911-004：费用结算 Phase 6 清洁六档房型规则、精确计价和异常人工复核。
- root/CRL-20260911-005：取消 ABN 数学校验和，网页与后端仅检查归一化后的 11 位数字。
- root/CRL-20260911-008：本人工作量与周结算列表兼容 React Native `_` 缓存参数，同时保持未知查询字段拒绝。
- root/CRL-20260912-001：费用结算异议由财务或管理人员确认原金额或编辑总额，并自动生成新版文件和重新发起本人确认。
- root/CRL-20260912-002：异议窗口展示本人本周申报内容、金额和鉴权证明照片，允许财务/管理直接确认或不计入后完成金额处理。
- root/CRL-20260912-003：异议中确认补充申报时按生效费用规则与 GST 自动写入结算明细并重算总额，手工改额仅保留给特殊调整。
- root/CRL-20260913-002：财务由本人已确认直达已付款，新付款只记录日期且不写转账编号；同事务写入已付款清洁支出，并在公司营收报表保留不重复计费的内部构成。
- root/CRL-20260913-001：本人补充内容 claim 提交与结算转入重新核对改为同一事务，网页和通知改用合作式文案。
- mobile/CRL-20260910-001：移动端个人资料表复用商业名称、GST 三态与生效日。
- mobile/CRL-20260911-001：移动端工作量反馈、证明草稿上传和周结算金额确认/异议。
- mobile/CRL-20260911-002：移动端费用结算 PDF 查看/分享和确认通知跳转。
- mobile/CRL-20260911-003：移动端个人资料同步取消 ABN 数学校验和，仅保留 11 位格式检查。
- mobile/CRL-20260913-001：移动端合并周结算问题入口，分为结构化补充内容和纯文字核对两条路径，并保留草稿/证明失败重试边界。
- mobile/CRL-20261003-001：移动端周提交预览明确把待财务审核反馈纳入完整总额，并说明只有财务核定有差异时才需再次确认。
- root/CRL-20260914-001：费用规则保存后保留所选生效日期，并在网页预先展示/禁用已结算锁定边界及中文错误提示。
- root/CRL-20260914-002：本人工作反馈金额使用正式结算算法只读预估，网页工时统一显示小时和分钟。
- root/CRL-20260914-003：网页公司核对工作反馈时自动展示规则金额与 GST 拆分，仅核对对应工作量并在确认时由服务端重新计算。
- root/CRL-20260930-005：网页人员资料允许 ABN/GST 留空，新增四种付款方式，并按 GST/付款方式条件化费用口径、文件与确认付款门禁。
- root/CRL-20260914-004：费用结算网页默认进入周结算，并按周结算、工作量反馈、人员与费用规则显示标签。
- root/CRL-20260922-001：周结算页将批量运行按钮明确命名为“批量生成与发起记录”，并恢复下方“周任务运行记录”标题。
- root/CRL-20260924-001：周提交预览 GET 兼容受限缓存参数，同时保持周提交 POST 严格参数边界。
- root/CRL-20260924-002：周提交预览返回安全明细与确认标识，服务端拒绝使用已变化的旧预览提交。
- root/CRL-20260924-003：上新房反馈改为记录起止时间和整数分钟，同时保留既有按次费用口径与历史记录兼容。
- root/CRL-20260924-004：上新房在本人预估、公司核对和周结算中统一改为按实际分钟折算小时计价。
- root/CRL-20260925-001：费用规则较早日期保存时明确历史区间；历史规则可完整复制到当前可写日期，并保留原历史版本。
- root/CRL-20260926-001：人员结算资料详情为有规则管理权限的账号只展示当前生效费用规则及逐项单价；历史版本仍留在费用规则抽屉，无当前版本时显示空状态。
- root/CRL-20260929-002：网页财务核对工作量的起止时间固定转换为 Melbourne 业务时区，不再随 CI 或运行机时区偏移。
- root/CRL-20260930-003：清洁周结算仅采用退房清洁任务，排除入住配对任务、住中清洁和其他非退房类型。
- root/CRL-20260930-004：财务确认计入工作量反馈时以业务字段和事务锁阻止不同请求 ID 的完全重复内容。
- mobile/CRL-20260914-002：移动端在已有生效规则时显示单价、GST 口径和预计金额，预估失败不阻止反馈。
- mobile/CRL-20260924-003：移动端上新房隐藏工作量输入，改用起止时间和自动时长摘要。
- mobile/CRL-20260924-005：移动端上新房规则与预计金额统一显示小时单价。

### 非保护范围

- 按具体房源 ID 或其他任务属性的高级覆盖规则、scheduler 部署启用与真实运行、银行 API、对象存储物理 ACL 调整、会计/税务最终审阅、生产迁移/部署与真机验证。

## FR-026：Property Guide 与已退休 Maintenance 路径不得在运行时修改 schema

- **维护责任范围：** backend Property Guide admin/public/link-sync；已确认无调用者的 Maintenance legacy helper
- **最后审查日期：** 2026-09-10
- **状态：** active

### 业务保护规则

- `property_guides`、`property_guide_revisions`、`property_guide_public_links`、`property_guide_public_sessions` 与 `property_guide_link_sync_logs` 及本组索引只能由 `20260910_r5_2b_property_guides_schema` migration 建立或演进；管理端、公开指南、任务列表链接解析和链接同步不得执行 `CREATE`、`ALTER`、`DROP` 或 schema repair。
- 进程启动只读取一次固定 R5-2B marker。marker 缺失或启动检查失败时，已有权限检查通过后的 Guide admin/link-sync API 与格式已验证的公开指南 API 返回 `503 { code: 'property_guide_runtime_schema_not_ready' }`；不得回退 runtime DDL。
- Mobile/Web 任务列表的 `resolvePropertyPublicGuideLinks()` 在 marker 未就绪时只保留既有 `properties.access_guide_link` fallback，不查询 Guide 表，也不得让缺 marker 造成整个任务列表为空。
- 历史 `property_guide_public_links.token_enc IS NULL` 代表不可逆的旧链接数据。迁移只保留可空字段，绝不自动重建、撤销或更换该链接；现有 stored-link fallback 保持原样。
- `public_access` 的 Guide 密码读取继续使用现有只读列契约和既有首次业务数据初始化，不在本 FR 中重定义其 schema。Maintenance 的已退休 foundation/work-task/progress helpers 不能再以“兼容”名义保留 runtime DDL；现有 `20260903_maintenance_runtime_schema` 仍是其正式 schema owner。

### 跨层适用范围

- **后端：** `/property-guides`、`/property-guide-link-sync`、`/public/guide/p/:token`、`/cleaning-app/tasks` 与 `/mzapp/work-tasks` 的 Guide 链接解析。
- **数据库：** `backend/scripts/migrations/20260910_r5_2b_property_guides_schema.sql`；启动期 `schema_migrations` marker 是 Guide schema 的唯一 readiness 读取。
- **一致性：** Guide revision/copy/publish/public-session 和 link-sync 业务语义保持不变；生产预检确认的 0 个重复 property 记录与 3 条缺 `token_enc` 历史链接不在 source migration 中被数据改写。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| migration owns canonical Guide schema、backfill、duplicate reconciliation 与 marker 顺序 | `backend/scripts/tests/test_r5_2b_property_guide_schema_contract.ts` | 静态验证所有 Guide table/index、可空 `token_enc`、marker 最后写入 | sufficient | `npm run test:r5-property-guide-runtime-schema --prefix backend` |
| admin/public/link-sync 无 runtime DDL、503 与 task-list fallback | `backend/scripts/tests/test_r5_2b_property_guide_schema_contract.ts` | 验证 startup marker、Guide API 受控失败、link resolver fallback、legacy Maintenance helper removal | sufficient | `npm run test:r5-property-guide-runtime-schema --prefix backend` |
| Guide 链接 URL 工具语义 | `backend/scripts/test_guide_link_sync_utils.ts` | 保留 public URL 组合与来源处理 | partial | `npm run test:guide-link-sync --prefix backend` |

### 验证策略

- **本地：** R5-2B static contract、Guide link utility、R5-1/R5-2A/Maintenance regression contracts 与 backend TypeScript build；不连接数据库。
- **部署前：** 单独授权执行目标数据库 migration，确认 marker、Guide canonical columns/indexes 与历史 `token_enc` NULL 数量；随后才允许部署应用。
- **部署后：** 对 Guide admin/public/sync 和 task-list refresh 抓取 SQL。上述运行路径的 `CREATE` / `ALTER` / `CREATE INDEX` 必须为零；任务列表 fallback 与既有 public-link token/session 流程需手工确认。

### 最后验证

- **CRL：** root/CRL-20260910-001
- **Commit：** not committed
- **日期：** 2026-09-10

### 相关 CRL

- root/CRL-20260902-002：R5-1 request schema marker 前置依赖。
- root/CRL-20260909-002：R5-2A core task runtime schema boundary。
- root/CRL-20260910-001：本次 R5-2B source candidate。

### 非保护范围

- CMS、Deep Cleaning、Inventory、CRUD、Finance、Orders、Invoices、其他 `public_access` 调用者，以及未列出的 R5-2C inventory。
- 未经单独授权的数据库 migration、Render 部署、生产数据写入、Mobile OTA 或真实设备验证。

## FR-025：核心任务事件、参与人和 RBAC 运行路径不得修改 schema

- **维护责任范围：** backend task events / cleaning task routes / MZapp / RBAC
- **最后审查日期：** 2026-09-09
- **状态：** active

### 业务保护规则

- `work_task_events_sequence_no_seq`、`work_task_event_versions`、`work_task_events`、`work_task_action_audits`、`work_task_participants` 及其 R5-2A 所有索引/约束只能由 `20260902_r5_2a_core_task_schema` migration 建立或演进；事件写入不得再执行 `CREATE`、`ALTER`、`DROP` 或 catalog/schema repair。
- `emitWorkTaskEvent()` 仍必须在同一业务语义内初始化缺失的 version row、分配唯一 `sequence_no`、写入 event 并通知；这属于业务数据初始化，不是 schema 初始化。并发写入不得产生重复 version 或 sequence。
- R5-2A 迁移负责 `work_tasks` 的五个扩展字段、`cleaning_tasks` 的任务列表/checkout/customer/inspection 字段、`orders.keys_required`、`users.delete_password_hash` / `color_hex`；所选 MZapp、Cleaning、Key Upload、day-end、RBAC 和 worker 路径不得在请求、cron、SSE、worker 或 module warmup 中再建表、加字段或建索引。
- 有 PostgreSQL 时，进程启动只读取一次固定 R5-2A marker。marker 缺失、检查失败或尚未完成时，依赖上述 schema 的受保护 HTTP 路由须在既有身份/权限检查之后返回 `503 { code: 'r5_task_runtime_schema_not_ready' }`；cron、worker 和事件写入必须 fail closed，不能回退 runtime DDL。全局 auth 不得因该 task marker 额外阻断与本 FR 无关的受保护路由。
- migration 必须先于删除 runtime DDL 的应用部署；marker 只能在所有 owned DDL 和 canonical dependency validation 成功后写入。已有完整 canonical migration 覆盖的依赖只验证契约，不重复定义其 schema。

### 跨层适用范围

- **后端：** task events / action audit、`/work-task-events/stream`、Task Center save-board、`/work-tasks`、所选 Cleaning/MZapp task 路由、MZapp alerts、RBAC roles/permissions、Key Upload/day-end cron 及 cleaning sync/backfill workers。
- **数据库：** `backend/scripts/migrations/20260902_r5_2a_core_task_schema.sql` 是本组新增/历史 runtime schema owner；`schema_migrations` marker 是启动期 readiness 的唯一读取。
- **一致性：** 不改变 event payload、participants 授权、任务排序/checkout/customer/inspection 业务规则、RBAC 权限语义或用户 session；缺 marker 时停止依赖该 schema 的业务操作，避免半结构写入。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| migration owns R5-2A DDL、marker 顺序和 canonical sequence/index/constraint contract | `backend/scripts/tests/test_r5_2a_core_task_schema_contract.ts` | 静态验证 migration 先校验 R5-1、建立/验证 event/event-version/action-audit/participants 与字段契约，所有完成后才写 marker | sufficient | `npm run test:r5-task-runtime-schema --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| HTTP、SSE、cron、worker、event 写入无 R5-2A runtime DDL 且 marker fail-closed | `backend/scripts/tests/test_r5_2a_core_task_schema_contract.ts` | 覆盖启动一次 marker、health readiness、权限后 503、selected routes、workers、Key Upload/day-end、RBAC 和 Task Center save-board；全局 auth 保持独立 | sufficient | `npm run test:r5-task-runtime-schema --prefix backend` |
| 并发 event version / sequence 与无 runtime DDL | `backend/scripts/tests/test_r5_2a_work_task_event_concurrency_integration.ts` | 在明确授权的非生产数据库中并发 emit 10 个事件，验证 version 为 1–10、sequence 唯一、SQL 无 DDL | partial | `R5_2A_TEST_DATABASE_URL=<non-production> R5_2A_TEST_DATABASE_WRITE=yes npm run test:r5-task-event-concurrency --prefix backend` |

### 验证策略

- **本地：** R5-2A static contract、auth role snapshot、backend TypeScript build、Feature Registry/ledger audit 和精确 diff 审查；不连接数据库。
- **非生产数据库：** 先独立执行 controlled migration 并确认 marker，再显式授权运行并发 event integration；不得使用 production URL。
- **部署前后：** 必须 migration first、marker confirmed、再部署应用。对任务事件、participants、MZapp/alerts、RBAC、Key Upload/day-end 的实际业务窗口抓取 SQL；本组 `CREATE` / `ALTER` / `CREATE INDEX` 应为零。

### 最后验证

- **CRL：** root/CRL-20260909-002
- **Commit：** not committed
- **日期：** 2026-09-09

### 相关 CRL

- root/CRL-20260902-003：原 R5-2A source candidate，未在其历史 base 推送。
- root/CRL-20260907-001：已关闭未合并的当前-Dev 对齐来源候选。
- root/CRL-20260909-002：基于当前 Dev 的重提取候选。

### 非保护范围

- R5-2B maintenance/property-guide runtime DDL、R5-2C inventory/CRUD/finance/orders/invoices、guest luggage/notification storage 等未选 runtime schema 路径。
- Production migration、Render 部署、production SQL 或数据写入；以及未经单独授权的 non-production concurrency integration。

## FR-024：订单取消记录位置、更新失败原因与详情日历定位

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-10-08
- **状态：** active

### 业务保护规则

- 订单取消只能改变订单状态及既有金额/任务投影语义；不得覆盖首次邮件时间、入住日期或退房日期。订单列表按邮件时间排序时，取消前后相对位置必须一致；相同或缺失邮件时间时必须由创建时间和订单 ID 形成确定性顺序。
- 订单日历是记录视图，不是财务收入筛选：取消订单必须以红色状态保留原入住区间，即使该订单不计入收入；取消不能令订单从日历消失或移动到其他日期。
- `PATCH /orders/:id` 的可预见失败必须返回安全、可读的 `message`、稳定 `code` 与（适用时）`field_errors`。不得把数据库原始错误、SQL 或连接细节返回到网页；系统错误只返回操作编号供服务端追查。
- 订单状态从非取消切换为取消时，授权必须读取用户全部有效角色与数据库权限的并集，不得只看主角色名称或静态角色种子。`order.write` 只授权普通订单编辑；取消还必须具备 `order.cancel`，结算期锁定时还必须同时具备 `order.cancel.override`。
- `/orders` 编辑抽屉必须把字段错误显示在相应输入项，并向用户说明权限、结算期锁定、订单不存在、确认码重复、日期不合法或网络连接失败等原因。
- `/orders` 编辑抽屉的“已取消”选项必须按实际有效 `order.cancel` 权限控制；缺权时禁用并说明原因，只有覆盖权限缺失时提示锁定期边界。已经取消的订单仍可在 `order.write` 范围内编辑其他字段，不得因当前缺少取消权限而被前端整体锁死。
- 订单详情的“查看日历”必须仅使用当前订单的房源 ID 和入住月份定位日历，关闭详情抽屉；不得通过确认码进行模糊匹配或改变订单数据。

### 跨层适用范围

- **后端：** `PATCH /orders/:id` 的更新校验、取消权限/结算锁定/重复确认码/安全错误响应；不改变导入、同步、历史回填或数据库 schema。
- **Web：** `/orders` 列表稳定排序、取消订单日历显示、编辑抽屉错误展示和详情到日历的直接导航。
- **入口：** 手动编辑、自动取消后的列表/日历刷新、订单详情抽屉。
- **一致性：** 订单时间与取消状态由后端保存，前端只按该记录显示并保持确定性排序；财务是否计入收入不再决定日历记录是否存在。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| PATCH 字段校验、日期错误的具体错误结构，以及取消后首次邮件时间保持不变 | `backend/scripts/tests/test_order_update_error_contract.ts` | 内存订单经真实 PATCH 请求验证 `ORDER_VALIDATION_FAILED`、字段错误、`INVALID_STAY_DATE` 和取消后的 `email_header_at` 不变 | sufficient | `./node_modules/.bin/ts-node --transpile-only scripts/tests/test_order_update_error_contract.ts`（在 `backend`） |
| 多角色取消权限、普通编辑边界与锁定期覆盖权限 | `backend/scripts/tests/test_order_cancel_permission_contract.ts` | 自定义主角色加客服次角色可使用有效权限并集取消；仅 `order.write` 仍可普通编辑但取消返回 `ORDER_CANCEL_FORBIDDEN` 且记录不变；锁定期要求 `order.cancel` 与 `order.cancel.override` 同时有效 | sufficient | `npm run test:order-cancel-permission --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| 取消前后列表位置与同值排序稳定 | `frontend/src/lib/orderSort.test.ts` | 取消仅修改状态时排序不变；相同邮件时间以创建时间/ID 稳定排序 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/orderSort.test.ts` |
| 编辑抽屉取消选项与有效权限一致 | `frontend/src/lib/orderPermissions.test.ts` | 缺少取消权限时禁用并解释；只有基础取消权限时提示锁定期边界；已有双权限或订单本来已取消时保持正确可用性 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false --cache=false src/lib/orderPermissions.test.ts` |
| 日历保留取消记录、详情直接跳转 | `frontend/src/app/orders/page.tsx` | 生产构建覆盖页面编译；管理员浏览器回归需确认红色取消条、正确房号/月和详情抽屉关闭 | partial | `npm run build --prefix frontend`，另行管理员手工回归 |

### 验证策略

- **后端：** 运行订单 PATCH 与取消权限契约和 TypeScript no-emit 检查；测试只使用内存 store 与本机回环 HTTP，不连接生产数据库。
- **Web：** 运行取消权限/排序单测、lint 与生产构建；发布前以具备次角色授权的测试账号和仅编辑账号确认取消选项、锁定期错误、已取消订单普通编辑，再以管理员账号确认取消单仍在原日期显示、错误提示/字段提示可读，以及详情“查看日历”定位正确。
- **生产数据：** 不做历史订单回填、取消重放、邮件同步或数据库写入。

### 最后验证

- **CRL：** root/CRL-20261008-001
- **Commit：** not committed
- **日期：** 2026-10-08

### 相关 CRL

- root/CRL-20260905-001：订单取消位置稳定、更新失败原因与详情日历直达
- root/CRL-20261008-001：订单取消权限改用有效多角色并集并对齐网页控件

### 非保护范围

- 订单导入、自动邮件同步、清洁任务执行、财务金额规则、历史订单批量修复和移动端显示。
- 未经明确授权的推送、部署、生产 API 调用、生产数据修改或真机验证。

## FR-023：房源营收前台恢复刷新与读取降频

- **维护责任范围：** web admin property revenue
- **最后审查日期：** 2026-09-04
- **状态：** active

### 业务保护规则

- `/finance/properties-overview` 首次进入必须加载当前范围数据且只能加载一轮；React Strict Mode 重放 mount/range effects 时不得登记第二轮请求。窗口 focus 与页面恢复 visible 事件必须合并防抖，最近一次完整成功刷新未满 60 秒时不得再次发起营收数据请求。
- 超过 60 秒的前台恢复刷新必须包含订单、财务、房源支出和范围租金，避免旧支出被错误显示为 `$0`；该刷新在后台静默执行，不切换整页或表格 loading。
- `properties`、`landlords`、`recurring_payments` 作为低频参考数据在页面会话内复用 5 分钟；范围租金缓存不得因每次 focus 被强制清空。月份、年度或范围由用户明确改变时仍必须刷新对应动态数据和范围租金。
- 月报预览或 PDF / 照片任务处理中不得启动后台恢复刷新；期间收到的恢复事件只记录一次，相关窗口或任务结束后再按 60 秒新鲜度规则补一次刷新。
- 后台刷新任一动态数据源失败时必须保留刷新前的完整动态数据显示安全提示；租金读取失败不得以空 map 覆盖已显示租金。显式范围切换失败不得沿用上一范围的动态数据。

### 跨层适用范围

- **客户端：** 房源营收页的初始加载、范围切换、focus / visibility 恢复、月报预览和 PDF 任务期间的刷新调度。
- **后端：** 不改变 API 或查询；继续使用既有 `/orders`、`/finance`、`property_expenses`、`/finance/rent-income-by-property`、`/properties`、`/landlords` 和 `recurring_payments`。
- **一致性：** 房源支出仍是营收汇总的必需动态来源；缓存只减少短时间重复读取，不改变金额算法或后端权威数据。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| Strict Mode 首次/范围去重、60 秒恢复新鲜度与 5 分钟参考数据缓存 | `frontend/src/lib/propertyRevenueRefreshPolicy.test.ts` | 用 fake timer 重放两次 initial/range effects，首次只产生 1 次请求且真实范围变化只追加 1 次；hidden、暂停和 60 秒内不刷新；首次/到期恢复刷新；参考数据缺失、未到期和到期判断 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/propertyRevenueRefreshPolicy.test.ts` |
| 页面刷新接线、失败保留与报告期间延后 | `frontend/src/lib/propertyRevenueExpenseFields.test.ts` | focus/visibility 使用后台刷新且不使用 pathname 重复触发；参考数据复用；动态失败保留；报告暂停后只调度一次 | partial | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/propertyRevenueExpenseFields.test.ts` |

### 验证策略

- **本地：** 运行上述定向测试、frontend TypeScript、lint、全量测试与 production build，并执行 Feature Registry / ledger audit。
- **开发环境：** 部署后用 Network 验证首次加载一次、60 秒内反复切换为 0 个新增营收请求、超过 60 秒只进行一次无 loading 的后台刷新；打开月报期间切换窗口不刷新，关闭后最多补一次。
- **数据库观测：** 若年度视图在降频后仍慢，再单独统计 `/finance/rent-income-by-property` 的按月查询数量并评估后端范围聚合；本 FR 不提前扩展后端。

### 最后验证

- **CRL：** root/CRL-20260904-008
- **Commit：** not committed
- **日期：** 2026-09-04

### 相关 CRL

- root/CRL-20260903-006：房源营收支出读取失败可见，并要求恢复刷新不得遗漏 `property_expenses`。

### 非保护范围

- 后端年度范围聚合、其他财务页面缓存、月报金额公式、PDF 队列、数据库 schema、生产部署与真实账号浏览器验证。

## FR-022：月报 PDF 内部服务身份、只读渲染与数据完整性边界

- **维护责任范围：** backend auth / Render PDF worker / frontend public shell and monthly statement print
- **最后审查日期：** 2026-09-04
- **状态：** active

### 业务保护规则

- 月报后台打印只能使用具有精确 subject、username、token use、service、scope 和 audience 的短期签名服务令牌；普通数据库用户不存在时仍必须返回 401，不能恢复任意 JWT 角色回退。
- PDF 服务身份只能访问月报打印页实际依赖的显式 GET 路径；任何写请求、未列出的读取路径、缺失或错误服务声明必须在路由处理前以 401/403 拒绝。
- PDF 服务身份的允许路径只能使用 PostgreSQL SELECT；数据库不可用、查询失败或必需规则表缺失时返回非 2xx，不得退回进程内空数组，不得触发 GET 内的 schema ensure、建表、改表或维修元数据回填。
- `pdfJobsWorker` 与认证 middleware 必须复用同一份服务声明定义，不能各自维护容易漂移的字符串或把服务身份注册成可交互登录的数据库用户。
- 公开月报打印路由可以复用全局页面壳，但不得触发真人管理端的 session / RBAC preload；打印请求仍可从 `auth` Cookie 取得服务令牌，且 `/rbac/my-permissions` 必须继续处于 PDF 服务身份白名单之外。
- 打印页跳转 `/login` 或出现 401/403 时必须归类为 `PRINT_AUTH`，在等待月报根节点超时前尽快失败，且不得进入 1/5/30 分钟自动重试队列。
- 月报打印页必须区分“请求成功但业务数据为零”和“请求失败后得到空数组”：任一必需读取失败时不得设置 `data-monthly-statement-ready=1`，也不得生成全零或缺项 PDF；真实零数据只有在所有必需读取成功后才允许输出。
- 打印页只向 Worker 暴露固定的数据源名称，不暴露响应体、令牌或 URL；Worker 读取到失败源后以 `PRINT_DATA_LOAD` 终止当前渲染，保留可重试语义供瞬时网络错误恢复。

### 跨层适用范围

- **后端：** 全局 `auth` 的内部服务分支、`/auth/me` 读取、月报打印所需的只读 API 路径和普通 missing-user 拒绝。
- **Render：** V3-Docker 的进程内 PDF kick 与独立 PDF-Recovery Cron 使用同一 Worker/服务令牌契约。
- **客户端：** 公开月报打印页跟踪房源、订单、租金分段、房东、财务、房源支出、周期付款、深清和维修读取结果；不改变管理端真实用户登录、角色展示、月报金额算法或下载按钮。
- **一致性：** 数据库用户与 session 继续作为真人身份权威；内部服务身份的管理员能力仅在显式月报只读路径内有效。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 精确服务声明、允许路径及数据库只读拒绝 | `backend/scripts/tests/test_pdf_render_service_auth.ts` | 正确服务令牌可读取 `/auth/me` 和月报依赖路径；错误 audience/claim 为 401；POST、`/rbac/my-permissions` 和其他未列出路径为 403；普通 missing-user 仍失败；服务读取的 DB-error fallback、DDL 与 GET 回填均由源码契约阻断 | sufficient | `npm run test:pdf-render-service-auth --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| Worker 共享声明及认证/数据失败快速终止 | `backend/scripts/tests/test_pdf_render_service_auth.ts` | Worker 不再内联旧虚拟 admin payload；`PRINT_AUTH` 不可重试；登录跳转先于月报根节点等待；Worker 等待 ready 或 error 并将数据 error 转为 `PRINT_DATA_LOAD` | sufficient | `npm run test:pdf-render-service-auth --prefix backend` |
| 打印数据失败不得伪装成全零成功 | `frontend/src/lib/monthlyStatementPrint.test.ts` | 失败源固定排序/去重；所有读取成功时允许真实零数据，任一读取失败时 ready 为 false | sufficient | `npm run test --prefix frontend` |
| 公开打印页隔离通用 RBAC 启动 | `frontend/src/lib/monthlyStatementSplitPdf.test.ts` | `AdminLayout` 的初始启动与 backend-unavailable 恢复均在 public route 跳过，同时保留 Cookie 令牌读取；服务白名单的 RBAC 拒绝由后端契约共同保护 | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/monthlyStatementSplitPdf.test.ts && npm run test:pdf-render-service-auth --prefix backend` |
| 真人用户角色快照安全边界 | `backend/scripts/tests/test_auth_role_snapshot.ts` | missing-user 不回退、DB-error 才回退、缓存/并发/失效行为保持 | sufficient | `npm run test:auth-role-snapshot --prefix backend` |

### 验证策略

- **本地：** 执行 PDF 服务认证、月报加载状态、既有 auth-role snapshot、PDF runtime contract、前后端 TypeScript/build、Registry/ledger audit 和精确 diff 审查。
- **部署后：** 先部署同一提交的前端、V3-Docker 与 PDF-Recovery；使用已授权的现有月报执行一次真实下载，确认 `/auth/me` 和全部必需数据读取成功、未跳登录、任务完成且金额与页面预览一致。该操作会创建/处理 PDF job，必须单独授权。

### 最后验证

- **CRL：** root/CRL-20260904-007
- **Commit：** not committed
- **日期：** 2026-09-04

### 相关 CRL

- root/CRL-20260904-005：月报 PDF 内部服务身份认证与数据加载失败防伪修复。
- root/CRL-20260904-007：公开打印页隔离通用 RBAC 启动并保持服务权限最小化。
- root/CRL-20260902-001：真人用户角色快照、同请求幂等和安全失效。
- root/CRL-20260830-001：PDF 队列事件唤醒与低频灾备恢复。

### 非保护范围

- PDF 模板排版、账务计算公式、发票合并结果、R2 对象存在性、Render 环境变量实际值、生产部署、生产 PDF 任务或真人账号权限调整。

## FR-021：Profile、日终和清洁媒体请求路径不得修改 schema

- **维护责任范围：** backend
- **最后审查日期：** 2026-09-02
- **状态：** active

### 业务保护规则

- 已登录的 Contacts、Profile、Profile document、`/cleaning-app` 与 `/mzapp` 清洁任务媒体和日终交接请求只能读取或写入业务数据；不得在请求中执行 `CREATE`、`ALTER`、`DROP` 或以 `information_schema` 推断这些业务字段是否存在。
- Profile 的 11 个资料字段、`cleaning_task_media.note` / `(task_id, type)` 索引，以及日终 media、handover、reject projection 只能由 `20260902_r5_1_request_schema` migration 建立或演进。
- 有 PostgreSQL 时，进程启动只读取一次固定 migration marker；marker 缺失、启动检查尚未完成或检查失败时，受影响路由必须在既有权限 middleware 之后返回 `503 { code: 'r5_request_schema_not_ready' }`，不能回退到运行时 DDL 或静默忽略。
- 本 FR 不覆盖日终提醒 cron、日用品/库存、发票、auth 或其他模块的历史 runtime DDL；它们仍属 R5-2 inventory，不能因 R5-1 被误称为已清除。

### 跨层适用范围

- **后端：** `/users/contacts`、`/users/me`、Profile document、Profile PATCH；`/cleaning-app` 的 inspection、completion、lockbox、self-complete、restock 媒体和 day-end read/write 路径；`/mzapp/cleaning-tasks` 的 lockbox-video 与 restock-proof write 路径。
- **数据库：** `backend/scripts/migrations/20260902_r5_1_request_schema.sql` 是唯一允许修改本组 schema 的交付物；生产 migration 必须在应用部署前单独授权、执行和验证。
- **一致性：** 不改变既有认证、权限、Profile DTO、媒体引用或日终业务数据；migration 未就绪时明确拒绝，避免半结构 schema 产生错误 payload。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| migration owns R5-1 DDL，受影响 API 无 schema mutation | `backend/scripts/tests/test_r5_1_request_schema_contract.ts` | 覆盖 Profile / `/cleaning-app` 与 `/mzapp` cleaning-media / day-end 全部入口、固定 marker startup check、权限后 503 fail-closed、migration 内容与 marker 写入顺序 | sufficient | `npm run test:r5-request-schema --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| Profile document API 仍保留私有资料契约 | `backend/scripts/tests/test_profile_compliance_document_contract.ts` | Profile 字段迁移位置改变后，私有 reader、引用约束、presence DTO 和 schema 初始化文件仍保持既有语义 | sufficient | `npm run test:profile-compliance-document --prefix backend` |

### 验证策略

- **本地：** R5-1 contract、Profile contract、backend TypeScript build、Registry/ledger audit 和精确 diff 审查。
- **部署前：** 单独用目标数据库确认 migration 文件可完整执行且 marker 在成功后出现；不得先部署已删除 request-DDL 的应用。
- **部署后：** 对 Contacts、Profile、Profile document、清洁媒体和日终 read/write 抓取 SQL；正常业务请求中 DDL 必须为零，Query Performance 中本组高频 DDL 应消失。

### 最后验证

- **CRL：** root/CRL-20260902-002
- **Commit：** not committed
- **日期：** 2026-09-02

### 相关 CRL

- root/CRL-20260902-002：R5-1 request-path schema mutation removal candidate.

### 非保护范围

- 日终提醒 cron、key upload SLA、日用品/库存、发票、auth 和其他模块的 runtime DDL inventory / cleanup。
- Production migration、Render deployment、production SQL 或数据写入。

## FR-020：受保护请求的角色快照与安全失效

- **维护责任范围：** backend auth / RBAC
- **最后审查日期：** 2026-09-02
- **状态：** active

### 业务保护规则

- 同一用户在一个 15 秒快照窗口内的受保护请求，只能复用一次数据库成功读取到的 `users LEFT JOIN user_roles` 角色结果；相同用户的并发 cache miss 只能合并为一次进行中的读取。缓存仅保存成功用户与其角色集合，合法空角色集合也是成功结果。
- 数据库成功返回用户不存在时必须拒绝认证，绝不能以 JWT 中的旧角色回退；只有数据库查询错误可以保留既有 JWT fallback，且 fallback 不得写入角色快照或成为后续请求的缓存。
- 同一 HTTP request 中重复挂载的 `auth`、`/auth/me` 和 `/rbac/my-permissions` 必须复用第一次 hydrate 的 `req.user`；`/rbac/my-permissions` 的显式 auth middleware 不得删除。
- 用户角色/密码变更、用户删除和 password-reset 的事务提交后必须立刻清理该用户本实例的角色和已知 session cache；写入 rollback 或失败不得失效。role rename/delete 与 internal bootstrap 成功后必须清空本实例角色快照。
- 角色快照及 in-flight map 必须有限：过期项或 LRU 超过容量时清理；single-flight 无论成功、用户不存在或数据库失败都必须释放。正常角色成员关系在多 Render 实例间允许最多约 15 秒最终一致，不以该缓存绕过用户删除或 session 吊销。

### 跨层适用范围

- **后端：** 全局 `auth`、`/auth/me`、`/rbac/my-permissions` 与用户/角色/密码写入的提交后失效。
- **客户端：** 不改变 token、API payload 或角色展示；客户端继续按服务端 `req.user`、permissions 响应做授权。
- **一致性：** `users` 与 `user_roles` 仍是角色权威，sessions 仍是会话权威；本 FR 不引入跨实例 Redis/pubsub 或数据库 migration。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 成功快照、single-flight、空角色、missing、DB-error fallback 与用户失效 | `backend/scripts/tests/test_auth_role_snapshot.ts` | 10 个并发相同用户只执行一次 loader；成功与空角色集合命中 cache；missing 不回退/不 cache；DB error 回退但每次重查；invalidate 后重查 | sufficient | `npm run test:auth-role-snapshot --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| request-level idempotence 与提交后失效边界 | `backend/scripts/tests/test_auth_role_snapshot.ts` | `auth` request marker、`/auth/me` 不二次 hydrate、`/rbac/my-permissions` 保留 auth、user role write 使用 transaction 后才失效 | sufficient | `npm run test:auth-role-snapshot --prefix backend` |

### 验证策略

- **本地：** auth-role snapshot contract、backend TypeScript build、feature-registry/ledger audit 和精确 diff 审查。
- **部署后：** 在相同受保护 API 请求量窗口比较 `users LEFT JOIN user_roles` Calls 增量；角色变更后在当前实例立即生效，并记录多实例最多 15 秒的预期最终一致窗口。

### 最后验证

- **CRL：** root/CRL-20260902-001
- **Commit：** not committed
- **日期：** 2026-09-02

### 相关 CRL

- root/CRL-20260902-001：认证角色快照、同请求幂等和安全失效。

### 非保护范围

- Redis/pubsub 跨实例即时权限撤销、权限码的 5 分钟 role-permission cache、数据库 schema/migration、Render/Neon 设置、Mobile/Web 刷新逻辑。

## FR-018：任务列表行李通知批量授权等价性

- **维护责任范围：** backend / mobile
- **最后审查日期：** 2026-08-30
- **状态：** active

### 业务保护规则

- `GET /mzapp/work-tasks` 返回的每条 `guest_luggage` 必须保留现有 notice 内容、版本、确认状态、cleaner/inspector 分组、用户名排序和当前用户确认语义。
- 批量装配只允许使用该 notice 的物业、任务日期及版本；cleaner 仍按 `cleaner_id → assignee_id` 回退，inspector 仍独立计算，且只承认 active cleaning task。不得因批量读取扩大跨物业、跨日期、已取消或 superseded 任务的可见范围。
- 一次工作任务列表刷新不得对每条 notice 分别调用 `loadGuestLuggageNotice()`；notice 详情和授权结果必须以固定数量的批量查询装配。

### 跨层适用范围

- **后端：** `/mzapp/work-tasks` 的行李通知读取、active task 授权、确认状态投影。
- **客户端：** Mobile 继续消费既有 `guest_luggage` payload；不新增字段、不在客户端重新推导授权。
- **入口：** 任务列表及其既有刷新、焦点恢复和 SSE 触发路径。
- **一致性：** 服务端仍是 notice 归属、参与人及 acknowledgement 的唯一权威；本修复不改变写入、确认或媒体代理权限。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 批量 notice 授权与 payload 等价 | `backend/scripts/tests/test_guest_luggage_work_tasks_batch.ts` | 多 notice 只执行一次授权查询；逐 notice 的 property/date/version、cleaner→assignee 回退、inspector 分组、acknowledgement、当前用户确认和空列表语义保持；任务列表不再逐条调用 helper | sufficient | `npm run test:guest-luggage-work-tasks-batch --prefix backend`（由 root `check:backend` / `check:full` 执行） |

### 验证策略

- **本地：** 运行批量 contract、既有 guest-luggage 规则/媒体可见性 contract、后端 TypeScript build、Registry/ledger 审计与精确 diff 审查。
- **部署后：** 在无业务写入的真实任务列表读取窗口比较 payload，并记录 Query Performance 增量；应不再出现每个 notice 各一条详情查询与授权 CTE。

### 最后验证

- **CRL：** root/CRL-20260830-002
- **Commit：** not committed
- **日期：** 2026-08-30

### 相关 CRL

- root/CRL-20260830-002：任务列表行李通知批量装配与 N+1 修复。
- root/CRL-20260812-006：当天任务临时通知已保存照片认证读取。

### 非保护范围

- 行李通知新增、编辑、删除、确认写入、通知派发和媒体代理权限策略。
- Mobile 刷新合并、私有媒体缓存、auth role cache、运行时 DDL 与 PDF worker。

## FR-017：PDF 队列事件唤醒与灾备恢复边界

- **维护责任范围：** backend / Render PDF worker / web monthly statement download
- **最后审查日期：** 2026-09-04
- **状态：** active

### 业务保护规则

- Finance、维修与深度清洁的 `pdf_jobs` 新建或复用的 `queued` job，必须在其入队 SQL 成功提交后安排一次进程内 kick；不得在事务提交前 claim。
- Web 存活期间，第一次、第二次和后续可重试失败分别在 1、5、30 分钟后再次 kick；该 timer 是即时恢复，不被表述为跨重启的持久调度。
- Render Cron 的 `PDF_JOBS_MODE=once` 必须先回收过期 lease，再逐 job 有界 drain 所有当前到期 job，随后关闭浏览器和数据库资源并退出；不能只处理单个 job。运行时间预算在启动每个 job 前检查；已开始的单个 PDF 不强杀，以避免中断已获取的 lease。
- 缺失、未知或不完整的 worker mode / daemon cron 配置必须停用 PDF scheduler；绝不回退为 `*/1` 轮询。`disabled` 不得访问 `pdf_jobs`。
- PDF 状态 GET 保持只读；正常即时处理来自 post-commit kick，不得把状态页刷新改造成新的全局轮询。
- 管理端月报错误弹窗的“重试”必须让同一次新建任务请求明确发送 `forceNew: true`；普通首次下载仍发送 false。不得先异步更新 React state 再立即点击隐藏按钮，否则当前请求可能继续复用旧的 queued / failed job。

### 跨层适用范围

- **后端：** finance、maintenance、deep-cleaning 的 PDF 入队路由；`pdfJobsWorker` 的 claim、retry 与 drain。
- **Render：** 独立 Cron Job 显式使用 `PDF_JOBS_MODE=once`；旧 Background Worker 仅在显式 daemon mode 加有效 cron 时运行。
- **客户端：** 月报下载入口的首次创建与显式重试必须向同一个 producer 传递不同的 `forceNew` 意图，不新增第二套队列。
- **一致性：** job 的 lease、`FOR UPDATE SKIP LOCKED`、失败状态及 `next_retry_at` 仍是数据库权威；无数据库 schema/data migration。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| fail-closed mode、1/5/30 retry、有限 drain 和无旧默认轮询 | `backend/scripts/tests/test_pdf_jobs_runtime_contract.ts` | 缺失/未知 mode 停用；once/daemon 显式；多 job 不同 retry due time 均保留；逐 job drain 与 Cron 退出路径存在；不存在 `*/1` fallback | sufficient | `npm run test:pdf-jobs-runtime --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| 三类 producer 的 post-commit wake | `backend/scripts/tests/test_pdf_jobs_runtime_contract.ts` | finance、maintenance、deep-cleaning 的 queued reuse 和每个 INSERT 都在响应前安排 kick | sufficient | `npm run test:pdf-jobs-runtime --prefix backend` |
| 管理端错误后强制新建月报任务 | `frontend/src/lib/monthlyStatementSplitPdf.test.ts` | “重试”先设置同步 ref，本次 click 立即消费并清零，create payload 使用该局部值；不再依赖异步 state | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/lib/monthlyStatementSplitPdf.test.ts` |

### 验证策略

- **本地：** 执行 PDF runtime contract、月报下载前端定向测试、前后端 build、Registry/ledger 审计与精确 diff 审查。
- **部署后：** 月中空队列持续 10 分钟不应出现周期性 `pdf_jobs` claim；创建一条非生产验证 job 应即时开始。Cron 的首次验证、Render 设置和生产数据边界须另行批准。

### 最后验证

- **CRL：** root/CRL-20260904-007
- **Commit：** not committed
- **日期：** 2026-09-04

### 相关 CRL

- root/CRL-20260830-001：PDF 空队列轮询改为事件唤醒与低频灾备恢复候选。
- root/CRL-20260904-007：管理端月报错误重试同步强制创建新任务。

### 非保护范围

- Render Cron 创建、旧 Background Worker 停用/删除、生产数据库写入、PDF 模板内容、其他高频 API、运行时 DDL 和移动端刷新优化。

## FR-015：日用品更换前后私有照片认证读取

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-09-03
- **状态：** active

### 业务保护规则

- `property_daily_necessities` 的更换前照片来自 `before_photo_urls`（兼容历史 `photo_urls`），更换后照片来自 `after_photo_urls`；三者都必须作为同一日用品记录的媒体关联参与授权判断，不能只读取旧的 `photo_urls`。
- 仅当 `inventory/...` 私有对象 key 与一条唯一、已授权的日用品记录精确关联时，认证媒体代理才可读取。错误记录、无关 key、歧义关联和未授权用户必须返回 `403`；已授权但对象不存在保持 `404`。
- Web 与移动端必须将 `inventory/...` 直接 key 和历史 R2 URL 规范化后交给认证媒体读取组件，禁止回退裸私有 URL。移动端日用品 `replaced` / `no_action` 历史记录须保留前后照片，详情和 viewer 使用相同任务上下文。

### 跨层适用范围

- **后端：** `/cleaning-app/media/image` 的 `inventory/...` 来源识别、日用品记录精确关联和移动反馈 payload。
- **Web：** 日用品更换前后照片的认证缩略图和预览。
- **移动端：** 日用品处理历史、缩略图、详情、viewer 与认证媒体代理上下文。
- **一致性：** 不改变 R2 ACL、角色矩阵、对象归属、数据库结构或照片上传写入链路。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 后照片精确关联与私有来源拒绝 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | `after_photo_urls` 命中允许；无关 `inventory/...` key 拒绝；日用品前后字段和查询候选存在 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| Web 直接 key / 历史 R2 URL 认证读取 | `frontend/src/lib/maintenanceFeedbackMedia.test.ts` | `inventory/...` key 和 legacy URL 均生成现有认证代理请求 | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceFeedbackMedia.test.ts --coverage.enabled=false` |
| 移动端前后照片与任务上下文 | `mz-cleaning-app-frontend/src/lib/cleaningMedia.test.ts` | 前后 `inventory/...` 照片走认证代理；日用品更换记录进入历史详情并展示两组照片 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningMedia.test.ts src/screens/tasks/FeedbackFormScreen.test.tsx` |

### 验证策略

- **本地：** 后端精确关联、Web URL 规范化、移动端认证渲染与历史详情的定向回归；共享代理和移动媒体工具的全依赖回归在提交前完成。
- **发布后：** 以有权账号验证日用品通知/反馈的缩略图 → 详情 → viewer；独立错误记录、无关 key 与越权用户仍应为 `403`。

### 最后验证

- **CRL：** root/CRL-20260817-003；paired mobile/CRL-20260817-003
- **Commit：** not committed
- **日期：** 2026-08-17

### 相关 CRL

- root/CRL-20260817-003：日用品前后照片精确关联、认证读取与 Web 预览候选。
- mobile/CRL-20260817-003：日用品历史前后照片认证渲染候选。

### 非保护范围

- 日用品库存数量、通知收件人、Push、Badge、R2 ACL、对象恢复和历史数据修复。

## FR-001：任务操作权限与 available_actions

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-08-11
- **状态：** active

### 业务保护规则

- 服务端 `available_actions` 是任务操作的权威来源；客户端不得在空列表时用旧角色或状态逻辑自行补按钮。
- `password_only` 只适用于 `upload_access_video`；不得把 `submit_inspection` 或通用完成动作错误地改成 password-only。
- 不同角色、参与者和任务状态的可操作性及禁用原因必须一致；客服、admin、线下经理在非参与任务上使用同样的管理动作矩阵，明确参与授权才显示对应执行动作。
- 管理视图的“全部”保持管理详情入口；切换到“我的”后，任务卡必须进入既有执行详情，不能因管理角色跳回管理页。
- “标记已退房”只可由真实 `checkout_clean` 来源生成；`checkin_clean` 即使带有订单号或旧缓存 action 也不得显示或调用该动作。合并卡只能携带真实退房子任务的来源 ID。
- 已完成的线下任务如需补充完成照片，必须由服务端显式下发 `append_completion_photo`；客户端只调用受权限控制的追加接口写入 `completion_photo_urls`，不能重新启用通用“标记完成”。追加成功以前不得显示为已保存；没有服务端删除动作时不得显示本地假删除。维修任务继续使用专用维修工作流。

### 跨层适用范围

- **后端：** payload 字段、action/permission、状态流转、空列表和历史状态兼容。
- **客户端：** 按服务端 action 展示、禁用原因、提交后的刷新。
- **入口：** 正常列表、任务详情、通知/深链接进入。
- **一致性：** Web、移动端不得重新推导后端权限。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 角色、参与者、状态和空 action 列表 | `backend/scripts/tests/test_work_task_actions.ts` | `available_actions`、`not_participant`、`task_completed`、password-only action | sufficient | `npm run test:work-task-actions --prefix backend` |
| 检查照片和 password-only 完成门槛 | `backend/scripts/tests/test_cleaning_task_transition_guard.ts` | 缺照片阻止检查完成；密码任务视频完成 | sufficient | `npm run test:cleaning-task-transition-guard --prefix backend` |
| 移动端提交后刷新保留退房标记 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | 服务端缺少 `checked_out_at` 时按稳定任务来源保留本地标记；服务端明确返回 `null` 时清除 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/workTasksStore.test.ts` |
| 详情页按服务端 action 进入 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 任务详情 action 展示和入口 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/TaskDetailScreen.test.tsx` |
| 已完成线下任务补充完成照片（后端 action / 写入） | `backend/scripts/tests/test_work_task_actions.ts` | 只对已完成、已授权的 `cleaning_offline_tasks` 下发动作；维修和未映射来源均被排除，追加只接受规范任务照片引用 | partial | `npm run test:work-task-actions --prefix backend` |
| 已完成线下任务补充完成照片（私有读取） | `backend/scripts/tests/test_cleaning_media_image.ts` | 认证代理必须以同一 `work_task_id` 精确匹配 `photo_urls` 或 `completion_photo_urls`，并在授权前拒绝歧义/未关联引用 | partial | `npm run test:cleaning-media-image --prefix backend` |
| 已完成线下任务补充完成照片（移动端） | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 有服务端动作时立即写入；缩略图/预览传任务上下文；保存失败不显示未落库照片；已完成照片无服务端删除动作时隐藏删除入口 | partial | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/TaskDetailScreen.test.tsx` |
| 管理角色详情动作矩阵（后端） | `backend/scripts/tests/test_work_task_actions.ts` | admin、线下经理与客服在非参与任务上只显示管理动作；显式参与授权保留检查入口 | sufficient | `npm run test:work-task-actions --prefix backend` |
| 管理角色详情动作矩阵（移动端旧 payload） | `mz-cleaning-app-frontend/src/lib/workTaskActions.test.ts` | admin、线下经理与客服在旧 payload 下保持管理动作一致 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/workTaskActions.test.ts` |
| 全部管理入口与我的执行入口 | `mz-cleaning-app-frontend/src/screens/tabs/TasksScreen.test.tsx` | 管理角色在“全部”进入 `ManagerDailyTask`；切换“我的”后进入执行详情 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tabs/TasksScreen.test.tsx` |
| 入住检查退房动作防护（后端） | `backend/scripts/tests/test_work_task_actions.ts` | 后端不为入住检查提供退房动作 | sufficient | `npm run test:work-task-actions --prefix backend` |
| 入住检查退房动作防护（移动端旧缓存） | `mz-cleaning-app-frontend/src/lib/workTaskActions.test.ts` | 旧客户端缓存不为入住检查提供退房动作 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/workTaskActions.test.ts` |
| 通知入口的本地 action 防护 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionCompleteScreen.test.tsx` | 入口 action 被服务端禁用时阻止提交 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/InspectionCompleteScreen.test.tsx` |

### 验证策略

- **backend 修改：** `check:fast`、backend targeted 和上述两个纯 contract test。
- **web/mobile 修改：** 对应客户端 targeted test，并核对入口和刷新。
- **跨层修改：** backend action/payload + 客户端渲染/导航/刷新。
- **发布前：** `npm run check:full`。

### 最后验证

- **CRL：** CRL-20260727-001
- **Commit：** not yet
- **日期：** 2026-07-27

### 相关 CRL

- CRL-20260722-013：仅改密码任务动作路由修复
- CRL-20260723-006：弱网视频提交与检查照片完成状态解耦
- CRL-20260724-010：任务详情展示补品填报照片与弱网状态
- CRL-20260727-001：管理角色统一客服任务详情入口
- CRL-20260811-006：已完成非维修任务补充完成记录照片（候选，未提交）

### 非保护范围

- 按钮颜色、间距和普通文案微调。
- 不改变 action 结果的组件重构。

## FR-002：自动任务与手动任务合并及字段继承

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-11-05
- **状态：** active

### 业务保护规则

- 同日合并卡必须保留正确的任务来源、执行人、检查模式、周转日期和状态。
- 手动任务的有效字段可以继承，但不能用占位值覆盖有效自动任务字段。
- 线下手动任务的执行人以 `work_tasks` canonical 投影为准；PATCH 指派必须与源任务原子一致，缺省字段不得覆盖既有执行人；显式 `assignee_id: null`、空字符串或纯空白表示取消指派，并将未完成任务恢复为 `todo`，不得继续返回“暂不支持清空执行人”。
- 合并结果必须区分 active、取消、延后和已完成来源，不能仅按首个子任务推导。
- 周转合并卡的入住晚数必须取后一个入住订单，并明确显示为“待住 X晚”，不能继续显示前一个退房订单的晚数。
- 同一订单、同一房源的入住 `new_code` 是对应退房任务 `old_code` 的唯一自动来源。填入、修改或清空入住新密码，都必须在同一事务内把对应退房旧密码更新为相同值或空值；退房尚未生成时先保存入住值，不提前创建任务，后来生成退房时从该订单最新入住新密码初始化。创建与保存并发必须由同一订单/房源锁和幂等同步收敛，不能因执行顺序漏写。禁止把任何上一笔/更早退房旧密码或另一订单入住密码作为兜底，也禁止向下一笔入住传播。
- 密码显示值/来源状态与写入目标身份必须分离：只要 canonical checkout/check-in source 唯一可靠，对应 `old_code_task_id` / `new_code_task_id` 即使当前密码为空也必须返回，不受 `pending_decision`、是否安排检查或检查人是否为空影响；合并时出现多个不同目标必须置空并 fail closed。密码目标不得加入或扩大 `active_source_ids`、清洁/检查执行来源或排序范围。
- `GET /mzapp/work-tasks` 的真实装配层必须保留 canonical task identity，再交给周转 helper 解析写入目标；内部 `__raw_id` 不能替代 helper 约定的 `id` / `taskId`。真实路由、纯 helper 和 Mobile 精确目标解析必须使用同一身份语义，避免单元测试通过但 API 响应缺目标。
- 纯入住任务不适用 `old_code`，纯退房任务不适用 `new_code`：不得从同房源历史退房、历史入住、当前订单另一侧字段或房号/日期猜测，也不得显示或继续写入这些遗留的不适用字段。历史值可留在底层避免无授权数据清理，但所有 Root/Web/Mobile 投影必须隐藏并标记 `not_applicable`，且不能被同值核对；人工旧密码本地纠正只适用于当前退房任务，不倒写入住来源，也不传播到任何前后任务。无可靠同订单来源时退房旧密码为空并标记 `needs_review`，流程可以继续但客户端不得显示隐藏的陈旧值或把它声明为“已核对”。legacy `type`-only 任务必须按实际入住/退房侧识别，不得因字段版本差异隐藏正确值或退回门禁箱密码。
- 密码权威状态必须区分 `needs_review`、系统生成、来源关联和明确人工确认，并记录来源 task/order/field。已有明确人工确认即使 `auto_sync_enabled=true` 也不得被自动同步覆盖；旧行无法可靠辨别来源时即使值恰好等于手机号派生建议也必须保留现值并待核对，不能只用值相等、缺少服务端事件或 `auto_sync_enabled=false` 猜来源。手工任务没有明确来源时保持待核对；客服可在 Web/Mobile 先查看脱敏影响预览，再用同值核对显式确认人工来源。
- 所有密码写入口和同步 worker 必须在任何任务行锁/更新之前规范化并全序取得旧/新房源的 property-chain advisory lock，行锁后还要核验任务未移动到未持有的链；删除、批量删除、Web 多任务核对和 Mobile 多 source 同样适用。订单任务必须与有效订单的 canonical 房源一致，并在密码核对/传播期间持有订单行稳定锁；同订单入住/退房 source/target 在锁后重新读取确认。订单任务不得通过通用任务 PATCH 单独换房源；跨房源、订单取消、任务取消/替代或来源漂移时必须 fail closed 且不可传播。终态和取消任务不可被传播改写，pending→终态与密码写同请求也必须在 receipt 前拒绝。Web 多任务同值核对和 Mobile 多 source 保存必须各自在一个事务内完成。相同 request ID/task/field 由唯一 receipt 幂等去重，重复点击不得刷新时间或重复发事件。
- Web、Mobile、同步 worker 和 API 的密码来源事件必须记录 request ID、角色、客户端、source/target 与结果，但事件、同步日志、删除审计、合卡 supersede 决策、通知正文、通知去重元数据及幂等回执不得持久化或广播密码/手机号原文或其可枚举弱哈希；通用 `canonical_value` / `manual_value` 结构和 JSON 字符串也必须脱敏。Mobile manager-fields 成功后必须使用同一事务的版本化权威回执更新当前/关联任务缓存；回执只返回实际受影响 source 的最终字段和 durable event 序号，不得猜测传播结果或把 15 天全量 GET 放在保存转圈内。幂等表只保存脱敏 task IDs/event receipt，响应丢失重放时重新读取当前权威值。相同 operation 的 SSE 可由客户端回执协调器去重，但未知/其他客户端 `password_authority`、只读历史权限变化和缺失/旧版回执仍必须触发安全刷新；check-in 时间等会改变角色投影的字段在回执落盘后只做非阻塞权威协调。其他日期缓存必须由不含密码的 authority marker 失效，旧列表响应只能叠加本次精确字段，不能覆盖同时到达的无关新字段。新后端在独立 MZ-091 migration marker 缺失时必须 fail closed，worker 不得继续运行。
- 历史订单的 `checkin_only` 修复只能创建缺失的 `checkin_clean`；任何已有入住任务（包括未分配、未锁定或仍为 `pending` 的人工编辑）都必须保护跳过，不得改写日期、密码、排期、状态或退房/延期检查投影。
- 普通同步与 `checkin_only` 同步的 active queue identity 必须包含作用域；两者可并存但不得互相覆盖 payload 或改变彼此的执行范围。同一作用域的重试仍可幂等合并。订单取消清理和删除 job 的 supersede 仅属于 `full`，受控 job 对这些场景必须无操作，不得取消任务或改变普通 job。
- 纯入住现场执行任务的检查完成依赖真实执行人 `assignee_id`；任务中心后端计数与网页本地草稿必须把该字段视为已安排，普通清洁任务仍以 `inspector_id` 为检查人。拖入或拖出检查人员行后，刷新不得把任务留在旧人员行。
- 普通清洁卡已安排检查时，在清洁人员名称下展示“检查：姓名”；纯入住现场执行不把执行人重复显示为普通检查人。
- 任务中心“未安排”提示对普通退房/清洁任务必须以清洁人员为准；仅分配检查人员时仍必须显示为未安排，检查人员不能代替清洁人员。纯入住现场执行仍以执行人判断。
- 网页任务中心必须直接读取并合并真实 `checked_out_at`；未开始的相关任务卡显示“已退房”，但不得改写底层 `status`，也不得覆盖进行中、待检查、已清洁或完成等更高优先级流程状态。

### 跨层适用范围

- **后端：** 合并查询、字段继承、来源优先级、历史空值和占位值兼容；清洁同步 job 的作用域身份、受控入住补建和索引迁移。
- **客户端：** 合并卡标题、状态、执行人、检查/清洁顺序和详情内容。
- **入口：** Web 清洁安排表、Web 任务中心、移动端任务列表和详情。
- **一致性：** 同一任务在 Web、移动端和刷新后使用同一合并结果。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 检查模式、周转日期和来源优先级 | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | same-day、pending、deferred、self-complete 合并 | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| 退房标记跨关联任务传播与合并状态优先级 | `backend/scripts/tests/test_task_assignment_canonical.ts` | 客服标记退房后，同订单或同房源日期的有效入住检查任务得到 `checked_out_at`；未开始显示退房，清洁进行中显示进行中，补品完成后客服/检查人员显示待检查 | sufficient | `npx ts-node-dev --transpile-only backend/scripts/tests/test_task_assignment_canonical.ts` |
| 线下任务执行人 source/canonical 一致性 | `backend/scripts/tests/test_offline_task_assignment_patch_contract.ts` | root backend Full 确认 assignee 的 omitted/null/空白语义、source/canonical 表确保、事务投影和 canonical 回读 | sufficient | `npm run test:offline-task-assignment-patch --prefix backend` |
| 线下任务执行人三角色授权 | `backend/scripts/tests/test_offline_task_assignment_patch.ts` | 客服、线下经理和 admin 的 HTTP/数据库验证，并覆盖 null/纯空白清空后 source/canonical 均为 null、状态恢复 `todo`；仅在显式非生产测试库、写入确认与生产库身份比对均存在时运行 | partial | `npm run test:offline-task-assignment-patch-integration --prefix backend` |
| 首次 PATCH 的 canonical 表确保顺序 | `backend/scripts/tests/test_offline_task_assignment_first_patch_contract.ts` | root backend Full 每次断言两张表确保均位于 `pgRunInTransaction` 和首个 `FOR UPDATE` 之前；独立 integration 脚本只在显式非生产测试库与写入确认下覆盖无投影首次写入与三角色 | sufficient | `npm run test:offline-task-assignment-first-patch --prefix backend` |
| 自动/手动字段继承、受控入住补建和队列作用域隔离 | `backend/scripts/tests/test_cleaning_sync_v2.ts` | 手动 placeholder、旧任务、同步后字段保留；`checkin_only` 只补缺失任务并保留未锁定人工日期/密码/排期；普通↔受控 job 双向不合并、同作用域幂等合并；取消订单的 scoped update 与 scoped delete 均不改变普通 job 或任务投影；scope-aware active-job 索引迁移/初始化契约 | sufficient | `npm run test:cleaning-sync-v2 --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| 同订单密码来源、权威状态与传播保护 | `backend/scripts/tests/test_cleaning_sync_v2.ts` | 同订单入住新密码填入/修改/清空；先入住后退房、先退房后入住、生成与同步收敛；纯入住与下一订单不继承历史，遗留纯入住 old_code 底层保留但所有投影隐藏；人工当前退房旧密码只在该退房任务保留；取消/房源漂移/终态/旧依赖 fail closed；重复 receipt 幂等与审计脱敏 | sufficient | `npm run test:cleaning-sync-v2 --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| 空密码写入目标与执行来源隔离 | `backend/scripts/tests/test_cleaning_turnover_display.ts` | 旧/新密码非空与首次空值均保留准确 checkout/check-in 目标；checkout-only active source 不被 check-in 密码目标扩大；合并的唯一目标保留、多目标歧义置空 | sufficient | `./backend/node_modules/.bin/ts-node-dev --transpile-only scripts/tests/test_cleaning_turnover_display.ts` |
| 同订单来源真实 PostgreSQL 事务、GET 投影与并发 | `backend/scripts/tests/test_mz091_password_chain_pg_integration.ts` | fail-closed 本机临时库身份校验；真实 Express `PATCH /cleaning/tasks/:id`、`GET /mzapp/work-tasks` 与 `PATCH /mzapp/cleaning-tasks/manager-fields`；Mobile 等价精确目标解析；纯入住/退房、空/非空密码、同日合卡、关联入住、pending-decision 无检查人、延后检查、stayover、终态、角色授权、错误目标、客需/时间/钥匙/单次多字段保存与权威 GET 回读；包含纯退房、无未来入住时钥匙目标必须绑定当前退房任务/订单并在重放时不重复事件；同订单关联/清空、legacy `auto_sync_enabled=false` 不冒充人工、人工退房本地纠正、`source_linked` source task/order/field、`manual_confirmed`、`needs_review` 空值、可靠合卡不恢复底层陈旧值、先后生成、两个独立 session 的创建/同步锁等待与收敛、跨订单旧依赖清除及精确清理 | sufficient | `MZ091_TEST_DATABASE_URL=<127.0.0.1:non-5432/mz091_test_*> MZ091_TEST_DATA_DIR=<exact-/tmp-cluster>/data MZ091_TEST_DATABASE_WRITE=yes MZ091_TEST_CONFIRM_EPHEMERAL=yes npm run test:mz091-password-chain:pg --prefix backend` |
| 密码事务、预览、迁移与客户端入口契约 | `backend/scripts/tests/test_mz091_password_authority_contract.ts` | Mobile manager-field 先取 property-chain 锁再同事务保存/传播、不吞异常、脱敏事件与通知 key、impact preview、Web 原子多任务核对、独立 runtime marker、receipt 表及受控迁移字段 | sufficient | `npm run test:mz091-password-authority --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| Web 合并卡展示 | `frontend/src/lib/cleaningDailyMerge.test.ts` | 每日清洁合并和来源展示；后一个入住订单的晚数优先并显示“待住 X晚” | partial | `npm run test --prefix frontend -- src/lib/cleaningDailyMerge.test.ts` |
| Web 任务中心字段展示与未安排统计 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 合并任务标题、状态和字段；退房入住卡显示“已住 X晚”和“待住 X晚”；纯入住拖入或拖出检查人员行时保留/清空 `assignee_id`，普通任务仍写 `inspector_id`；只有检查人员的普通清洁任务仍计入未安排 | partial | `npm run test --prefix frontend -- --coverage.enabled=false src/app/task-center/taskCenterDisplay.test.ts` |
| Web 任务中心真实退房状态投影 | `backend/scripts/tests/test_web_task_capabilities.ts` | 离线内存任务中心把真实 `checked_out_at` 从退房子任务合并到周转卡并显示“已退房”，同时保留 canonical `assigned`；`in_progress` 仍显示“进行中”，无退房标记仍显示“已分配” | sufficient | `DATABASE_URL='' ./backend/node_modules/.bin/ts-node-dev --transpile-only backend/scripts/tests/test_web_task_capabilities.ts` |
| 任务中心待确认检查计数 | `backend/scripts/tests/test_task_center_inspection_readiness.ts` | 已分派纯入住现场执行任务不计入待确认检查；未分派纯入住与无检查人的普通清洁仍计入 | sufficient | `./backend/node_modules/.bin/ts-node-dev --transpile-only backend/scripts/tests/test_task_center_inspection_readiness.ts` |
| 移动端周转展示 | `mz-cleaning-app-frontend/src/lib/turnoverDisplay.test.ts` | 合并卡周转和检查显示 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/turnoverDisplay.test.ts` |
| 移动端检查任务退房状态展示与流程优先级 | `mz-cleaning-app-frontend/src/lib/taskVisualTheme.test.ts` | 未开始检查任务显示“已退房”；合并任务有清洁进行中时显示“进行中”，清洁完成且检查未完成时显示“待检查” | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/taskVisualTheme.test.ts` |

### 验证策略

- **纯函数/展示修改：** 对应 backend/frontend/mobile targeted test。
- **数据库同步修改：** 先确认测试数据库非生产，再运行 `test_cleaning_sync_v2.ts`；未确认前不得宣称完整覆盖。
- **跨层修改：** 后端合并结果 + Web/mobile 显示和刷新。
- **发布前：** `npm run check:full`，另行完成安全的数据库测试。

### 最后验证

- **CRL：** root/CRL-20261106-001
- **Commit：** not committed
- **日期：** 2026-11-06；manager-fields 版本化局部权威回执、幂等重放脱敏存储和 Mobile 非阻塞缓存协调已由隔离 PostgreSQL/HTTP 与 Mobile Jest/typecheck/lint 验证；完整门禁与物理设备验收状态见对应 CRL，未提交、推送或发布。

### 相关 CRL

- CRL-20260727-003：网页任务中心周转卡显示已住与待住晚数
- CRL-20260712-003：清洁安排表周转合并保留 active 手工任务
- CRL-20260712-004：任务中心客人需求过滤 null 占位值
- CRL-20260712-005：手动补位合并继承安全字段并记录冲突
- CRL-20260712-007：每日清洁显示手工补位冲突明细
- CRL-20260712-008：手工补位自动合并字段可信度规则优化
- CRL-20260725-008：移动端退房标记刷新保留与合并卡 payload 修复
- CRL-20260725-016：客服退房状态同步到检查人员关联任务
- CRL-20260725-017：修复退房标记覆盖清洁与检查进行状态
- CRL-20260725-022：每日清洁周转卡显示后续订单待住晚数
- CRL-20260731-009：线下任务执行人 canonical 一致性
- CRL-20260805-008：恢复线下任务指派 PATCH 业务契约与质量门执行链
- CRL-20260804-009：历史 `type` 兼容的同订单密码回填
- CRL-20260806-001：纯入住任务继承上一段有效旧密码
- root/CRL-20260820-004：历史订单入住任务受控队列范围保护
- root/CRL-20260825-002：任务中心检查分派与维修详情展示
- root/CRL-20261007-001：网页任务中心沿用真实退房标记显示“已退房”，并保留流程状态优先级。
- root/CRL-20261101-001：MZ-091 最近来源边界、权威状态、原子传播、人工修正保护与脱敏审计。
- root/CRL-20261102-001：MZ-091 更正为同订单入住新密码唯一来源，移除纯入住/下一订单历史密码传播。
- root/CRL-20261104-005 / mobile/CRL-20261104-002：MZ-091 空密码写入目标与 Mobile 缺目标刷新恢复。
- root/CRL-20261105-003：MZ-091 真实 work-tasks 装配恢复 canonical 密码目标身份并覆盖 manager-fields 保存链。
- root/CRL-20261106-001 / mobile/CRL-20261106-001：MZ-110 manager-fields 局部权威回执与保存后非阻塞缓存协调。

### 非保护范围

- 不改变合并结果的卡片颜色、间距和普通文案。
- 不影响业务结果的组件拆分。

## FR-003：任务修改脏数据识别与通知去重

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-07-25
- **状态：** active

### 业务保护规则

- 只有实际业务字段变化才触发任务更新通知。
- 同一业务变化不能因为合并卡、刷新或多入口保存重复通知。
- 通知收件人按服务端策略和角色组计算，不能由客户端页面自行扩展。
- null、占位值和旧格式不能被误判为新的业务修改。

### 跨层适用范围

- **后端：** 脏字段比较、合并去重、通知策略和 event queue 语义。
- **客户端：** 保存反馈、通知展示、重复事件处理和刷新。
- **入口：** Web 编辑保存、移动端通知列表、通知详情和重新进入任务。
- **一致性：** 通知内容和收件人以服务端策略为准。

- MZ-100：新消息的信息中心正文显示已保存的密码变更值，锁屏 Push 正文仍隐藏；服务器私有 `_inbox_body` 不得进入 Push data。历史隐藏消息不回填；收件人、角色权限、Badge、event_id/去重不变。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| MZ-100 信息中心与推送分离 | `backend/scripts/tests/test_mz100_notification_password_channels.ts` | 新建/更新/清空/无变化、历史兼容、私有正文隔离、各入口接线 | sufficient | `npm run test:mz100-notification-password-channels --prefix backend` |
| 通知策略、角色组和未知事件 | `backend/scripts/tests/test_app_notification_policies.ts` | policy key、角色组、未知 kind | sufficient | `npm run test:app-notification-policies --prefix backend` |
| 实际字段变化后的通知去重 | `backend/scripts/tests/test_task_assignment_canonical.ts` | 清洁任务更新、合并卡 group key、重复事件 | not-wired | `npx ts-node-dev --transpile-only backend/scripts/tests/test_task_assignment_canonical.ts` |
| 同步时忽略占位或无效变化 | `backend/scripts/tests/test_cleaning_sync_v2.ts` | placeholder、历史字段继承和同步结果 | not-wired | `npx ts-node-dev --transpile-only backend/scripts/tests/test_cleaning_sync_v2.ts` |
| Web 保存和任务中心反馈 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 保存后的任务显示和变更提示 | partial | `npm run test --prefix frontend -- src/app/task-center/taskCenterDisplay.test.ts` |
| 移动端通知读取和去重展示 | `mz-cleaning-app-frontend/src/lib/notificationInbox.test.ts` | 通知缓存和重复事件处理 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/notificationInbox.test.ts` |

### 验证策略

- **通知纯规则修改：** notification policy test + 客户端通知 test。
- **数据库事件/去重修改：** 仅在确认非生产测试数据库后运行写测试。
- **任务中心修改：** 后端 dirty-field/event 证据 + Web/mobile 保存和刷新证据。
- **发布前：** `npm run check:full`；数据库写测试单独记录实际环境和结果。

### 最后验证

- **CRL：** not yet
- **Commit：** not yet
- **日期：** not yet

### 相关 CRL

- CRL-20260705-003：任务中心保存通知按实际改动和合并卡片去重
- CRL-20260712-003：清洁安排表周转合并保留 active 手工任务
- CRL-20260712-004：任务中心客人需求过滤 null 占位值
- CRL-20260712-005：手动补位合并继承安全字段并记录冲突

### 非保护范围

- 通知卡片的颜色、图标和普通文案微调。
- 不改变事件语义的展示组件重构。

## FR-004：检查、自完成、补品和挂钥匙流程

- **维护责任范围：** backend / mobile
- **最后审查日期：** 2026-11-04
- **状态：** active

### 业务保护规则

- 检查照片、补品、挂钥匙和自完成必须按任务类型和 inspection scope 执行各自门槛。
- 缺少必需照片时不得完成检查；password-only 视频流程不得被普通检查照片门槛阻塞。
- password-only 历史执行记录只允许读取准确 source 的当前挂钥匙视频，不得借检查 scope 显示清洁完成照、检查照、钥匙照或补品媒体。当前 `assignee_id` 保留职责；`inspector_id` 仅在 assignee 为空时兜底。当前媒体 uploader 或与当前视频数据库 `created_at` 完全一致的最新同 source `upload_access_video` 审计可证明历史执行人，旧上传审计不得读取后来替换的视频；普通检查审计、其他 source 上传审计、取消/删除/被替代任务和无职责用户必须失败关闭。
- 普通检查只有在必需照片完整保存到本机或已有可靠远端引用后才能进入视频流程；客人已到达并急需入住时，必须通过明确的 `guest_arrival_confirmed` 豁免记录。
- 状态流转、提交后刷新和失败重试必须保持可恢复，不得把中间状态误判为已完成。
- 普通检查提交必须等待同一清洁任务的补品记录和房源照片已持久化；检查入口和后端接口都不得只凭共享 `status` 放行，清洁未提交时清洁补品入口必须仍可恢复编辑。
- 自完成挂钥匙视频必须复用本机优先的媒体队列；文件上传成功但任务记录保存失败时，页面必须显示失败、保留本地文件和远端引用，并在重进/重试时只补做未完成步骤。该自完成视频动作不得套用普通检查的“清洁补品 + 房源照片 + 检查照片”前置；最终自完成仍按其自身视频、完成照片和补品门槛完成。
- Android 照片在本地草稿、上传和历史媒体读取链路中必须保持可解码的 JPEG；格式转换失败不得把原始 HEIC/未知字节以错误 MIME 继续上传，也不得在客户端伪装成黑色缩略图。
- 清洁照片上传响应中的稳定 `cleaning/...` 对象 key 必须跨队列、本地清理、业务提交和任务刷新保留；有 key 时不得只保存可能无法解析或访问的 R2 URL，缩略图、预览和原图必须可通过认证媒体代理读取。
- 日终交接已登记的 `cleaning/...` 照片必须经同一认证媒体代理读取；仅记录所属人或既有日终管理角色可读取。同一 key 若跨任务、日终、临时通知、房源反馈或外部维护媒体，或跨日终用户、日期或类别登记，必须拒绝读取。
- 当天任务临时通知照片必须精确关联一条 `guest_luggage_notices.photo_urls` 记录，并携带相同的 `guest_luggage_id` 用于缩略图和原图预览；只有当日对应房源的活跃清洁/检查执行人或既有管理查看角色可读取，缺少上下文、未关联、歧义或跨来源冲突一律拒绝。
- 当天任务临时通知刚上传但尚未保存关联的照片，只能用该次选图的本地 URI 预览；不得请求认证代理或把未关联对象伪装成已保存。保存成功后才清除本地预览并以返回通知 ID 读取已登记引用；保存失败时必须保留本地 URI 与远端引用以便重试。
- 上传队列成功回调后，页面仍可能使用本地 `file://` 引用；在页面切换到远端媒体引用前不得立即删除本地副本，已同步孤儿文件交给既有延迟清理机制处理。
- 挂钥匙页收到后台检查队列事件时只能静默同步当前校验结果，不能重置为阻塞“校验中”；重拍必须先成功持久化新的本地队列项，才能清理旧的未同步视频。
- 钥匙照片被删除后，钥匙照片上传动作必须恢复可用，不得因为补品已提交、清洁状态已进入完成态或共享任务状态已推进而阻止重新上传；钥匙照片仍存在时继续保持已记录状态。
- 补品提交完成后的钥匙重传不得把 `done`、`cleaned`、`restock_pending`、检查中间态或其他已推进状态覆盖为 `in_progress`；钥匙上传事件必须增量合并，不能用不完整任务刷新覆盖已保存的补品消耗照片。
- 正式检查与补充已成功保存到服务器后，只允许从相册追加新的“清洁问题反馈”；已提交的检查、补货和问题照片必须保持只读，追加问题不得替换历史媒体或再次推进任务状态。
- 普通检查的补品凭证只能记录非终态 `record_restock_proof`，不得伪造正式检查完成；终态任务必须在任务行锁内、任何媒体/审计/幂等 receipt 写入前拒绝。媒体、非终态审计和 receipt 必须共享同一事务，失败全部回滚；相同 receipt 的重放或并发重试只能产生一次业务写入、广播和通知。旧版精确 `mzapp.cleaning_tasks.restock_proof` 审计仍只作兼容排除，不得阻塞后续真实检查照片保存。
- 追加问题照片在上传成功但服务端业务保存失败时，必须保留本地草稿和远端引用；重试只能补做业务保存，不得重复上传已确认的照片。
- 自完成完成照片的客户端必拍清单、后端保存 schema、最终完成门槛、任务卡状态投影和管理端详情展示必须使用同一组区域：基础房间照片、浴室下水口、电视和空调遥控器同框的一张必拍照片及吸尘器使用后。新照片继续使用 `remote_tv` 区域；旧 `remote_ac`、`remote_controls` 记录重进时必须合并展示，不能丢失。刚拍完的本地大图必须显示与最终上传相同的房号/执行人/时间水印，远端图片继续由既有上传链路实际写入水印。
- 自完成补品草稿只能保存用户已明确选择的结果；未选择项必须保持空状态并回显为“待确认”。未结束自完成任务进入页面必须确认房号，已结束状态重进不得重复阻断查看。可选的补品图片字段没有远端引用时必须从请求中省略，不能以空字符串触发服务端非空校验。
- admin、客服和线下经理进入同一管理详情时，必须能只读查看自完成保存的 `completion_*` 照片。合并卡需要查询所有关联清洁任务；其中某个历史/关联任务的照片请求失败时，已成功读取的完成照片必须继续显示，且失败不能伪装成“暂无”。
- 管理角色看到的可靠同周转自完成合卡，必须沿用清洁源已经计算并绑定到准确两条 source 的权威自完成进度；关联入住的未分配或待处理检查投影只能补充入住资料，不得把整卡改成“待检查”。只有 `self_complete`、可靠周转 identity、准确双 source 且无执行/人员/展示冲突时才可沿用；普通同日检查、延期检查、不同周转、来源不明或冲突必须 fail-closed，取消状态继续优先。配对 `root/CRL-20261025-004` 与 `mobile/CRL-20261025-004` 已由用户选择为本地提交范围，尚未推送或发布。

### 跨层适用范围

- **后端：** action、状态流转、完成门槛、缺失项、追加媒体和历史状态兼容。
- **客户端：** 检查步骤、补品/钥匙按钮、禁用原因、提交反馈、房号确认和刷新。
- **入口：** 任务列表、详情、检查完成页、通知/深链接。
- **一致性：** 客户端只执行服务端允许的流程，不绕过完成门槛。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 检查照片和 password-only 状态门槛 | `backend/scripts/tests/test_cleaning_task_transition_guard.ts` | 缺照片、视频保存、password-only 完成 | sufficient | `npm run test:cleaning-task-transition-guard --prefix backend` |
| password-only 历史视频只读职责与媒体隔离（HTTP） | `backend/scripts/tests/test_mzapp_form_photo_routes.ts` | `/work-tasks` 历史入口到 form-photo/Range 流；当前 assignee、仅无 assignee 的 inspector 兜底、非空不同 uploader 与当前视频同事务 audit actor 分别可读、legacy 空 uploader 可读精确 media ID；旧审计/替换视频、清洁完成/检查/钥匙/补品照片、普通检查审计、跨 source、无关人员和取消任务拒绝 | partial | `npm run test:mzapp-form-photo-routes --prefix backend` |
| password-only 历史视频当前媒体与审计关联（SQL 契约） | `backend/scripts/tests/test_work_tasks_cleaning_candidate_scope.ts` | 日期先筛候选 task id、再从该 task 全部视频选择当前记录并只关联同事务 `upload_access_video` 审计；uploader/audit actor 独立，checkout/自完成/普通检查旧入口与排序保持；新 CTE 尚无隔离 PostgreSQL 执行覆盖 | partial | `npm run test:work-tasks-cleaning-candidate-scope --prefix backend` |
| inspection photo 区域兼容性 | `backend/scripts/tests/test_mzapp_form_photo_read.ts` | cleaning-app 与 legacy mzapp 的检查照片 schema 接受 `bathroom`，数量上限为 3 | not-wired | `npx ts-node --transpile-only backend/scripts/tests/test_mzapp_form_photo_read.ts` |
| 操作 action 和状态结果 | `backend/scripts/tests/test_work_task_actions.ts` | fill supplies、挂钥匙、检查完成、`inspected` 中间态继续挂钥匙、password-only `inspected` 终态、restock_pending、清洁完成后钥匙照片已删除时允许重新上传 | sufficient | `npm run test:work-task-actions --prefix backend` |
| 钥匙重传状态保持与事件字段 | `backend/scripts/tests/test_work_task_actions.ts` | `done`、`completed`、`cleaned`、`restock_pending` 等已推进状态重传不写入 `in_progress/started_at`，首次上传才进入 `in_progress`；事件只携带状态变化和钥匙照片字段 | sufficient | `npm run test:work-task-actions --prefix backend` |
| 后端清洁/检查流程状态不能被退房标记覆盖 | `backend/scripts/tests/test_task_assignment_canonical.ts` | 客服合并卡和检查人员任务在未开始、进行中、补品完成后三态保持正确状态 | sufficient | `npx ts-node-dev --transpile-only backend/scripts/tests/test_task_assignment_canonical.ts` |
| 移动端清洁/检查流程状态不能被退房标记覆盖 | `mz-cleaning-app-frontend/src/lib/taskVisualTheme.test.ts` | 合并任务有清洁进行中时显示“进行中”，清洁完成且检查未完成时显示“待检查”，未开始任务仍显示“已退房” | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/taskVisualTheme.test.ts` |
| 自完成合卡状态不被入住检查接管（Root） | `backend/scripts/tests/test_cleaning_inspection_merge.ts` | BO717 的 checkout-only 清洁投影仅凭唯一 canonical 双 source 生成权威进度；关联入住的待检查或挂钥匙事实、第三 source、来源冲突不得推进退房自完成状态；普通检查、execution、取消和不可靠 identity 保持原状态并 fail-closed | sufficient | `npm run test:cleaning-inspection-merge --prefix backend` |
| 自完成合卡状态不被入住检查接管（Mobile） | `mz-cleaning-app-frontend/src/lib/taskVisualTheme.test.ts` | 移动端沿用服务端权威自完成状态，不让关联入住检查投影覆盖清洁进度；同时回归实时任务状态合并 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/taskVisualTheme.test.ts src/lib/workTasksStore.test.ts` |
| 实时事件的检查状态投影 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | 普通检查的 `inspected` 投影为 `to_hang_keys`；password-only 仍投影为 `done` | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/workTasksStore.test.ts` |
| 钥匙重传不触发整卡覆盖 | `mz-cleaning-app-frontend/src/lib/workTasksStore.test.ts` | 仅状态/钥匙照片字段的钥匙重传事件走安全增量合并；含 `started_at` 等非安全字段的旧事件被识别为需整卡同步 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/workTasksStore.test.ts` |
| 检查面板步骤和缺失项 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 四个核心步骤和检查入口 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 检查成功后的清洁问题追加 | `backend/scripts/tests/test_inspection_issue_append_contract.ts` | 仅已检查任务可追加、按 `inspection_unclean` 计数与插入、具备幂等 receipt，且不删除历史检查媒体或再次流转状态 | partial | `./backend/node_modules/.bin/ts-node-dev --transpile-only backend/scripts/tests/test_inspection_issue_append_contract.ts` |
| 检查/补品进入前房号确认与问题追加重试 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 两个编辑表单先确认房号；已完成任务即使入口缺少 `readOnly` 也跳过确认；检查批次 `synced` 后仅相册追加清洁问题；服务端保存失败保留远端断点且重试不重复上传；遥控器只拍一张但电视仍必拍 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/InspectionPanelScreen.test.tsx src/screens/tasks/SuppliesFormScreen.test.tsx` |
| 补品“已补充”相机与照片门槛 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 点击“已补充”调用相机；拍照成功后写入 `restocked` 与本地补货照片 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 补品新增入口的本次/下次状态语义 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | “添加其他要补充项”保持待处理；“添加下次要补充项”加入后直接为 `carry_forward` | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 补品加载态与读取失败不显示虚假空状态 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 补品请求未完成时不显示“没有待补充项”；请求失败显示重试入口，成功重试后显示缺失项目 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 浴室整体照片与必拍校验 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 其他区域已有照片但浴室为空时，提交被拒绝并提示浴室照片 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/inspectionPanelSubmitQueue.test.ts` |
| 自完成补货结果、房号确认和完成照片区域 | `mz-cleaning-app-frontend/src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` | 自完成页显示“现场够用/已补充/下次退房补”；已补充必须有凭证，空白项目和误存的 `ok` + 空补货结果都不伪装为已选择；未结束任务先确认房号，已结束任务直接查看；客厅/沙发/卧室/厨房显示指定拍摄提示；电视和空调遥控器合为一个必拍位且只保留一张，旧遥控器区域兼容显示；本地大图显示水印并使用全屏预览 | partial | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` |
| 自完成挂钥匙视频弱网恢复与普通检查前置隔离 | `mz-cleaning-app-frontend/src/lib/inspectionMediaQueue.test.ts` | 自完成视频使用同一私有队列和自完成业务路由；业务保存失败不误报已同步；普通检查仍受前置阻断，自完成视频不要求普通检查补品/房源照片；两条路由事务保存动作、媒体和时间 | partial | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/inspectionMediaQueue.test.ts src/screens/tasks/CleaningSelfCompleteScreen.test.tsx && npm run test:cleaning-task-transition-guard --prefix backend && npm run test:idempotency-submit-id-contract --prefix backend` |
| 挂钥匙视频静默刷新与重拍本地保留 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionCompleteScreen.test.tsx` | 全局检查队列事件不会把已打开的完成页切回阻塞校验；新视频本地入队失败时保留旧的待上传视频，入队成功后才清理旧副本 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/InspectionCompleteScreen.test.tsx` |
| 管理详情自完成完成照片关联与部分失败展示 | `mz-cleaning-app-frontend/src/screens/tasks/ManagerDailyTaskScreen.test.ts` | active source、`cleaning_task_ids`、旧来源 ID 均进入完成照片读取；一个关联任务失败时成功照片继续保留并去重 | partial | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/ManagerDailyTaskScreen.test.ts` |
| 自完成完成照片跨层区域一致性 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 自完成最终完成门槛和工作任务状态投影均要求浴室下水口、电视遥控器、吸尘器使用后；保存 schema 接受电视和可选空调遥控器区域，并兼容旧遥控器记录 | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| 自完成队列分步提交与可选字段 | `mz-cleaning-app-frontend/src/lib/cleaningConsumablesSubmitQueue.test.ts` | 完成照片先本机暂存，只有标记完成时才进入逐张上传与单次业务保存；补品同步不得提前上传或保存暂存完成照片；未拍可选客厅补品照片时不传空字符串 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/cleaningConsumablesSubmitQueue.test.ts` |
| 完成照片读取失败不清空当前显示 | `mz-cleaning-app-frontend/src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` | 已有完成照片后再次读取失败时仍保留照片，不把失败误判为空 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` |
| 清洁人员补品拍摄、离线提交和状态反馈 | `mz-cleaning-app-frontend/src/screens/tasks/SuppliesFormScreen.test.tsx` | 本地照片、待同步、取消和失败解锁；只点一项后重新进入时其余项目仍待确认 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/SuppliesFormScreen.test.tsx` |
| 补充与完成入口的补品草稿回显 | `mz-cleaning-app-frontend/src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` | 只点一项后重新进入时其余项目仍显示“待确认”；旧的明确“足够”记录映射为“现场够用”，不把空状态误标为已选择 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` |
| 检查完成页入口防护 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionCompleteScreen.test.tsx` | action 禁用、视频队列和待同步 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/InspectionCompleteScreen.test.tsx` |
| 完成页视频上传与业务保存状态 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionCompleteScreen.test.tsx` | 视频文件已上传但业务保存失败时显示真实错误，不误显示联网恢复；进入页面触发既有队列处理 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/InspectionCompleteScreen.test.tsx` |
| 视频前置的本机照片门槛 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 普通任务照片未完成时阻止视频；本机照片完成但弱网时允许视频入队 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/inspectionPanelSubmitQueue.test.ts` |
| 完成页视频门槛与客人到达豁免入口 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionCompleteScreen.test.tsx` | 普通任务未完成照片时阻止进入视频；客人到达豁免后允许视频入队 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/InspectionCompleteScreen.test.tsx` |
| 服务端客人到达豁免与视频门槛 | `backend/scripts/tests/test_cleaning_task_transition_guard.ts` | 客人到达豁免可提交空照片批次并完成视频状态门槛 | sufficient | `npm run test:cleaning-task-transition-guard --prefix backend` |
| 检查同步幂等 ID与历史队列迁移 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 超长历史 `submit_id` 自动迁移；已有媒体上传成功时只重试失败的补品/检查业务保存步骤 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/inspectionPanelSubmitQueue.test.ts` |
| 后端保存接口共享幂等 ID上限 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | cleaning-app、mzapp 的检查/补品/反馈保存接口使用共享 256 字符上限，不回退到旧 120 字符限制 | not-wired | `npm run test:idempotency-submit-id-contract --prefix backend` |
| 自完成补货凭证授权与前置 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 只有自完成任务的清洁执行人（或受控手工 action）可用 `self_complete_restock`；仍先要求消耗品记录，审计为 `fill_supplies`，不套用检查专用的房源照片前置 | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| 普通检查补品凭证事务路由 | `backend/scripts/tests/test_mzapp_restock_proof_transaction_route.ts` | 实际 Express 路由与真实事务 wrapper 接入隔离内存适配器；覆盖 cancelled/ready/completed/done 零写入拒绝、审计失败回滚、receipt 重放不重复写入/副作用、同 receipt 并发重试按任务行锁串行且有超时、补品替换保留无关检查/挂钥匙媒体 | sufficient | `npm run test:mzapp-restock-proof-transaction --prefix backend` |
| 普通检查补品凭证 PostgreSQL 驱动级事务 | `backend/scripts/tests/test_mzapp_restock_proof_postgres_integration.ts` | 本机一次性 PostgreSQL 16.15 上执行实际 Express 路由、真实 `pg` 事务、SQL 触发失败回滚、receipt 重放及双连接真实行锁；任何 DDL 前核对服务端数据库/地址/端口/`/tmp` data directory；2026-11-01 已在独立随机端口和 `mz073_*` 合成数据库通过，测试后确认无残留 schema、服务停止且专用临时集群已清理 | sufficient | `MZ073_SQL_INTEGRATION_DATABASE_URL=<loopback-random-port-mz073-db> MZ073_SQL_INTEGRATION_EXPECT_DATA_DIRECTORY=<approved-/tmp-cluster> MZ073_SQL_INTEGRATION_WRITE=1 MZ073_SQL_INTEGRATION_CONFIRM_EPHEMERAL=1 npm run test:mzapp-restock-proof-postgres --prefix backend` |
| 清洁未提交时阻止检查提交 | `backend/scripts/tests/test_work_task_actions.ts` | `cleaning_submission_ready=false` 时禁用检查照片和挂钥匙 action，并保留清洁补品 action | sufficient | `npm run test:work-task-actions --prefix backend` |
| 纯入住检查不套用清洁提交前置 | `backend/scripts/tests/test_work_task_actions.ts` | `checkout_clean` 的 `cleaning_submission_ready=false` 仍禁用检查/挂钥匙；`checkin_clean` 不套用该门槛 | sufficient | `npm run test:work-task-actions --prefix backend` |
| 检查提交前置断言和共享任务恢复 | `backend/scripts/tests/test_cleaning_task_transition_guard.ts` | `checkout_clean` 缺少清洁补品/房源照片时返回 `CLEANING_SUBMISSION_REQUIRED`；`checkin_clean` 只跳过清洁前置、仍保留检查照片状态门槛 | sufficient | `npm run test:cleaning-task-transition-guard --prefix backend` |
| 移动端清洁恢复入口 | `mz-cleaning-app-frontend/src/lib/workTaskActions.test.ts` | 共享状态已为 `inspected` 但清洁提交状态为 false 时补品入口保持可编辑；钥匙照片删除后即使任务已完成仍保留重新上传入口 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/lib/workTaskActions.test.ts` |
| 任务详情钥匙照片重传入口 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 清洁提交完成且钥匙照片已删除时，任务详情的上传钥匙按钮仍可点击 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand src/screens/tasks/TaskDetailScreen.test.tsx` |
| 检查页提交前置提示 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 检查页仅服从服务端 action；纯入住检查不被旧 `cleaning_submission_ready=false` 本地阻止 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 检查照片上传进度不重载草稿 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 连续队列进度通知仍更新同步状态，但不重复读取冻结草稿 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/InspectionPanelScreen.test.tsx` |
| Android 本地照片格式统一 | `mz-cleaning-app-frontend/src/lib/imageCompression.test.ts` | HEIC 转换成功生成新的 JPEG URI；转换失败或伪造原 URI 结果时阻断上传 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/imageCompression.test.ts` |
| Android 媒体预览失败反馈 | `mz-cleaning-app-frontend/src/components/CleaningMediaPreview.test.tsx` | 缩略图或原图加载失败显示明确错误并允许重试；本地 URI 同时用于两层 Image 时不产生重复 key，不伪装成黑色加载态 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/components/CleaningMediaPreview.test.tsx` |
| Android 认证媒体私有缓存 | `mz-cleaning-app-frontend/src/lib/cleaningMediaCache.test.ts` | 带认证的远端清洁媒体下载为应用私有文件 URI，供安卓原生 Image 渲染，下载失败时保留已有缓存 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningMediaCache.test.ts` |
| 后端图片上传、读取格式与已登记媒体绑定 | `backend/scripts/tests/test_cleaning_media_image.ts` | HEIC/缺失 MIME 统一为 JPEG；无效图片返回 `IMAGE_FORMAT_UNSUPPORTED`；代理只读取已登记媒体并在 R2 读取前 fail closed | sufficient | `npm run test:cleaning-media-image --prefix backend` |
| 同 key 跨任务或跨媒体类型授权冲突 | `backend/scripts/tests/test_cleaning_media_image.ts` | 代理仅允许唯一任务且唯一媒体类型的已登记引用；任一冲突一律拒绝读取 | sufficient | `npm run test:cleaning-media-image --prefix backend` |
| 日终交接媒体代理授权 | `backend/scripts/tests/test_cleaning_media_image.ts` | 已登记日终照片进入受控代理；库存管理员作为日终管理角色仍受记录级授权，记录所属人允许、无关角色或清洁员拒绝；owner/date 专用分支在 R2 读取前拒绝同 key 的任务、日终、临时通知、房源反馈或外部维护关联。实际 R2 对象读取端到端验证仍待补充 | partial | `npm run test:cleaning-media-image --prefix backend` |
| 当天任务临时通知后端授权 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 认证代理按保存通知记录和当前角色授权，并拒绝缺少通知上下文或跨来源冲突 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 当天任务临时通知客户端认证请求 | `mz-cleaning-app-frontend/src/lib/cleaningMedia.test.ts` | 缩略图和预览构造同一 `guest_luggage_id` 认证请求 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningMedia.test.ts` |
| 当天任务临时通知原图预览上下文 | `mz-cleaning-app-frontend/src/components/CleaningMediaPreview.test.tsx` | 缩略图与原图预览带相同通知上下文 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/components/CleaningMediaPreview.test.tsx` |
| 当天任务临时通知卡片传参 | `mz-cleaning-app-frontend/src/components/GuestLuggageCard.test.tsx` | 卡片向缩略图和预览传递相同 notice ID 与 Bearer token | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/components/GuestLuggageCard.test.tsx` |
| 当天任务临时通知保存前本地预览 | `mz-cleaning-app-frontend/src/screens/tasks/ManagerDailyTaskScreen.test.ts` | 刚上传照片优先保留本地 URI，已保存照片才携带 notice ID 走认证读取 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/ManagerDailyTaskScreen.test.ts` |
| 管理端客厅多图兼容和重试入口 | — | 当前移动端 `origin/Dev` 已无历史多图测试；需恢复或新增测试以覆盖兼容单图、稳定顺序和失败重试 | missing | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/ManagerDailyTaskScreen.test.ts` |
| 任务媒体类型与参与关系读取授权 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 未分配用户不能用已知 key 越权；检查媒体、挂钥匙视频、补货凭证和普通媒体按任务级可见性分别判定 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 清洁媒体 key 跨钥匙上传和刷新保留 | `mz-cleaning-app-frontend/src/lib/keyUploadQueue.test.ts` | 上传返回 key 时钥匙业务 payload 优先使用 `cleaning/...` key；无 key 时保留 URL fallback | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/keyUploadQueue.test.ts` |
| 清洁媒体 key 跨补品提交和刷新保留 | `mz-cleaning-app-frontend/src/lib/cleaningConsumablesSubmitQueue.test.ts` | 上传返回 key 时补品和完成照片业务 payload 优先使用 `cleaning/...` key | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningConsumablesSubmitQueue.test.ts` |
| 清洁媒体 key 跨检查提交和刷新保留 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 检查/补货凭证保存使用稳定 key，业务保存失败重试不重复上传 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/inspectionPanelSubmitQueue.test.ts` |
| 后端清洁媒体 key 格式校验 | `backend/scripts/tests/test_cleaning_media_reference.ts` | 允许安全 `cleaning/...` key，拒绝路径穿越、查询参数和非 key URL | sufficient | `npm run test:cleaning-media-reference --prefix backend` |
| 上传成功后的页面媒体引用切换 | `mz-cleaning-app-frontend/src/lib/cleaningConsumablesSubmitQueue.test.ts` | Android 页面使用的本地副本不会在成功回调中提前删除；同一命令同时覆盖钥匙队列和钥匙详情远端刷新 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningConsumablesSubmitQueue.test.ts src/lib/keyUploadQueue.test.ts src/screens/tasks/TaskDetailScreen.test.tsx` |

### 验证策略

- **backend 修改：** action/transition contract test；涉及补品凭证事务时同时运行实际 Express 路由 + 事务适配器组合测试；驱动、回滚或锁语义变化时，另在明确隔离的一次性本机 PostgreSQL 合成数据库中运行显式集成命令，不得借生产数据库补测。
- **mobile 修改：** 对应 screen test + mobile typecheck/lint；涉及队列时增加队列测试。
- **跨层修改：** 后端门槛、客户端显示/提交/刷新和通知入口。
- **发布前：** `npm run check:full`。

### 最后验证

- **CRL：** root/CRL-20261104-003
- **Commit：** not committed
- **日期：** 2026-11-04；MZ-106 password-only 当前视频职责、任务列表到媒体、旧审计/替换视频及照片隔离合成回归通过；新 CTE 未做隔离 PostgreSQL 执行，未部署或真机验收。

### 相关 CRL

- CRL-20260812-006：当天任务临时通知已保存照片认证读取
- CRL-20260812-007：当天任务临时通知保存前本地预览
- CRL-20260812-008：日终媒体跨来源冲突 fail-closed 补丁
- mobile/CRL-20260817-001：挂钥匙视频静默刷新与重拍本地保留
- root/CRL-20260817-001：FR-004 挂钥匙视频回归映射
- root/CRL-20261022-006：MZ-073 补品凭证不得误记正式检查完成
- root/CRL-20261101-001：MZ-073 实际 Express 路由与事务适配器组合回归
- root/CRL-20261104-003：MZ-106 password-only 历史挂钥匙视频恢复并保持照片媒体隔离
- CRL-20260723-006：弱网视频提交与检查照片完成状态解耦
- CRL-20260724-014：修复厨房照片连续拍摄卡住
- CRL-20260725-021：修复检查与补品保存的超长幂等 ID失败
- CRL-20260725-001：明确补品照片上传状态
- CRL-20260727-007：钥匙重传保持任务状态并保留补品照片
- CRL-20260725-009：检查人员点击“已补充”自动打开相机
- CRL-20260725-010：检查照片新增浴室整体区域
- CRL-20260728-005：自完成完成照片新增浴室下水口、遥控器并统一完成门槛
- CRL-20260729-001：自完成照片全屏预览、水印和单一遥控器拍照位
- CRL-20260729-002：自完成补品可选客厅照片空字符串参数修复
- CRL-20260729-003：自完成挂钥匙视频弱网同步与检查前置隔离
- CRL-20260729-004：管理详情恢复自完成完成照片展示
- CRL-20260725-011：检查照片提交后的待挂钥匙状态与刷新稳定性修复
- CRL-20260725-012：浴室整体照片上限调整为三张
- CRL-20260725-013：检查面板客厅提示与同步状态位置调整
- CRL-20260725-016：客服退房状态同步到检查人员关联任务
- CRL-20260725-017：修复退房标记覆盖清洁与检查进行状态
- CRL-20260726-009：挂钥匙视频业务保存状态不再误判为离线
- CRL-20260725-018：检查人员补充项新增入口区分本次与下次退房
- CRL-20260725-019：检查照片本机就绪后才允许视频并支持客人到达豁免
- CRL-20260725-020：检查页补品加载态与读取失败防止误判为空
- CRL-20260704-011：移动端检查照片弱网待同步修复
- CRL-20260726-001：修复清洁人员补品状态回显把未选择项标成足够
- CRL-20260726-008：清洁人员房间完成照片接入唯一草稿队列与幂等提交
- CRL-20260726-007：检查提交必须等待清洁补品与房源照片
- CRL-20260728-001：移动端房号确认、遥控器合拍与检查后清洁问题追加
- CRL-20260731-005：纯入住检查错误清洁照片前置修复
- CRL-20260731-007：检查照片上传进度不重载草稿
- CRL-20260731-008：清洁媒体完整性、多图展示与安全清理
- CRL-20260805-008：恢复清洁媒体读取唯一归属、日终媒体授权和质量门执行链

### 非保护范围

- 流程页面的颜色、间距和普通文案调整。
- 不改变提交门槛和状态结果的组件重构。

## FR-005：离线媒体上传、业务提交与本地清理

- **维护责任范围：** backend / mobile
- **最后审查日期：** 2026-10-09
- **状态：** active

### 业务保护规则

- 视频、检查照片、补品照片和反馈提交队列可以独立重试，单步失败不能抹掉已成功步骤。
- 业务记录未确认保存成功前，必须保留本地媒体和失败诊断。
- 已有远端引用且最终同步成功后，才允许清理本地媒体；缩略图生成失败不得误删原文件。
- 页面仍持有本地 `file://` 媒体引用时，队列不得在成功回调中抢先删除该文件；同步孤儿文件使用已有延迟清理机制回收。
- 媒体类型、任务 ID 和提交动作必须保持正确关联，不能只凭本地预览判断业务保存成功。
- 补品页面入队后不得再走第二套直传/直提交逻辑；队列是唯一执行者，持久化草稿是唯一提交进度事实来源。
- 草稿、队列项、提交和每张媒体都必须有稳定 ID；每张媒体必须记录 `local_uri`、`remote_url`、上传状态和稳定错误码。
- 所有可跨网络失败或 App 重启恢复的清洁媒体队列，必须以持久化队列项生成稳定 `task_id + media_id`，并上传已持久化的固定字节，不得在每次重试时重新压缩生成新内容。服务端对稳定 key 只能条件创建：相同指纹复用既有对象，首次存储成功但响应丢失时由对象校验恢复；同一 ID 对应不同原始内容、水印或业务上下文必须返回冲突，禁止覆盖或静默吞掉新照片。
- 挂钥匙视频的对象上传与任务挂载是两个独立幂等步骤。客户端必须把同一持久化队列 ID 同时作为媒体 ID 和业务 `operation_id`；两条业务路由必须锁定任务、在同一事务内检查/保存 receipt，并在重放时跳过媒体行替换、状态流转、广播和通知。新的 operation ID 可替换单一挂钥匙视频，但同一 operation ID 改 URL 必须冲突。
- 每张照片上传成功后，必须先完成草稿整快照写入和读回校验，再尝试删除本地文件；删除失败只能进入清理任务，不能使业务提交失败。
- 业务提交成功后才清理整份草稿；网络/5xx 使用退避和上限，400/401/403、本地文件丢失进入明确阻断状态。
- 同一队列项不可并发执行；已上传媒体和业务提交超时重试不得重新上传已确认的照片。
- 检查已成功同步后的清洁问题追加必须单独持久化本地草稿；上传成功但追加业务保存失败时保留远端引用，重试不得重复上传。
- 线下任务说明照片的新写入必须保存服务端返回的 `r2://<namespace>/mzapp/...` 稳定引用；认证读取必须先精确匹配 `work_tasks.photo_urls` 和 `work_task_id`，再校验 manager/view-all、assignee 或 manual participant。历史 `.r2.dev/mzapp/...` 或当前配置 public base 下的安全 HTTPS 对象只能在已记录同一任务时由服务端认证代理读取；未知主机、查询/片段、认证信息、端口、路径穿越和未关联引用一律拒绝。
- 认证读取的 401/403 与 404 必须分别显示权限不足与照片不可用，均不得重试；只有网络、超时或 5xx 可显示重试。终态响应不得继续使用缓存副本。
- 移动端缩略图读取失败不得只显示空白占位：必须保留并显示经认证代理分类后的 403/404 原因，网络、超时或 5xx 必须提供明确的重试入口；这只说明客户端边界，实际服务端根因仍须由受控请求追踪确认。
- 清洁、检查、钥匙和补货照片在业务保存时必须记录当前认证用户的 `uploader_id`；认证代理在精确匹配照片引用及可选 `source_task_id` 后，允许该记录的准确上传人或既有任务角色/能力读取。没有记录上传人不会自动补权，错任务、未关联、歧义或其他用户仍失败关闭。
- 除挂钥匙视频继续使用专用角色规则外，清洁任务照片的读取边界必须与任务可见参与者一致：manager/view-all、`cleaner_id`、`inspector_id`、`assignee_id` 和有效手工参与者可查看该任务的全部照片；未参与且无管理权限的用户仍拒绝。
- 房源问题反馈列表中的当前任务 ID 只是进入该房源历史的查看上下文，不代表每张历史照片的原上传任务；对象 key 唯一匹配一条问题反馈记录、且当前任务本身对请求用户可见时，认证代理必须允许按该问题反馈记录授权，不能因历史原任务 ID 不同而先行 403。当前任务不可见、无记录、反馈或任务关联歧义、日终/临时行李跨来源冲突仍失败关闭。

### 跨层适用范围

- **后端：** 媒体类型、任务 ID 聚合、认证上传人持久化、精确任务上下文、业务保存结果和重复提交兼容。
- **客户端：** 上传状态、独立队列、失败步骤、重试入口、本地保留和清理。
- **入口：** 任务详情、检查面板、补品页、通知/恢复后重试。
- **一致性：** 本地“已保存”不能代替服务端业务保存确认。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 视频队列独立重试和不重复上传 | `mz-cleaning-app-frontend/src/lib/inspectionMediaQueue.test.ts` | 业务保存失败、上传中断、超时重试 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/inspectionMediaQueue.test.ts` |
| 稳定媒体对象的并发、断响应与冲突 | `backend/scripts/tests/test_immutable_media_upload_contract.ts` | 同 key 并发只创建一次、存储成功后响应丢失复用、不同内容同 ID 返回冲突、本机 fallback 同字节复用；经 idempotency contract 接入 fast CI | partial | `npm run test:immutable-media-upload --prefix backend` |
| 挂钥匙视频业务挂载幂等 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | cleaning-app 与 mzapp 两条路由共享 receipt scope、任务行锁、单视频替换、冲突与重放跳过副作用 | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| App 重启后的稳定媒体与业务操作 ID | `mz-cleaning-app-frontend/src/lib/inspectionMediaQueue.test.ts` | 重启后的 `uploading` 视频沿用同一 media/operation ID，业务保存重试不重复上传 | sufficient | `npm run test -- --runInBand --no-cache src/lib/inspectionMediaQueue.test.ts`（在 mobile） |
| 日终照片队列稳定 ID | `mz-cleaning-app-frontend/src/lib/dayEndHandoverQueue.test.ts` | 日终队列携带稳定 task/media ID 且不重复压缩 | sufficient | `npm run test -- --runInBand --no-cache src/lib/dayEndHandoverQueue.test.ts`（在 mobile） |
| 钥匙照片队列稳定 ID | `mz-cleaning-app-frontend/src/lib/keyUploadQueue.test.ts` | 钥匙队列携带稳定 task/media ID 且不重复压缩 | sufficient | `npm run test -- --runInBand --no-cache src/lib/keyUploadQueue.test.ts`（在 mobile） |
| 检查与补货照片队列稳定 ID | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 检查/补货队列携带稳定 task/media ID 且不重复压缩 | sufficient | `npm run test -- --runInBand --no-cache src/lib/inspectionPanelSubmitQueue.test.ts`（在 mobile） |
| 检查提交队列分步失败和本地保留 | `mz-cleaning-app-frontend/src/lib/inspectionPanelSubmitQueue.test.ts` | 缺照片、部分成功、重试、缩略图失败、相同 action 绑定不重复触发刷新 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/inspectionPanelSubmitQueue.test.ts` |
| 检查成功后的问题照片追加断点 | `mz-cleaning-app-frontend/src/screens/tasks/InspectionPanelScreen.test.tsx` | 相册选图、上传后业务保存失败保留草稿，重试只调用追加保存而不重复上传 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/InspectionPanelScreen.test.tsx` |
| 补品提交队列和部分上传 | `mz-cleaning-app-frontend/src/lib/cleaningConsumablesSubmitQueue.test.ts` | 弱网入队、逐张断点、只重试失败照片、补货凭证先上传再批量写入 restock proof、业务提交超时不重复上传、连续入队去重、并发 worker、400/401/403 阻断、本地文件丢失、5xx 退避、稳定 ID 跨存储读取 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/cleaningConsumablesSubmitQueue.test.ts` |
| 清洁人员房间完成照片队列 | `mz-cleaning-app-frontend/src/lib/cleaningConsumablesSubmitQueue.test.ts` | 完成照片拍摄后仅本机暂存；最终标记完成才逐张上传并以稳定 `submit_id`/`step_key` 单次业务保存；失败保留本地原图、成功后进入延迟清理 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/cleaningConsumablesSubmitQueue.test.ts` |
| 补品页面唯一提交入口 | `mz-cleaning-app-frontend/src/screens/tasks/SuppliesFormScreen.test.tsx` | 页面只持久化/入队，队列状态刷新页面，后台完成不残留离线提示 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/SuppliesFormScreen.test.tsx src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` |
| 补品页面唯一提交入口 | `mz-cleaning-app-frontend/src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` | 页面只持久化/入队，队列状态刷新页面，后台完成不残留离线提示 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/screens/tasks/SuppliesFormScreen.test.tsx src/screens/tasks/CleaningSelfCompleteScreen.test.tsx` |
| 补品提交错误分类 | `mz-cleaning-app-frontend/src/lib/api.test.ts` | 5xx 转为可退避的稳定 `SERVER_ERROR` | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/api.test.ts` |
| 补品业务提交后端幂等契约 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 补品接口接受共享长度限制，使用 `cleaning_task_consumables` + `consumables_submit` receipt，并在重复/冲突前检查、成功后保存 | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| 清洁人员完成照片业务提交幂等契约 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 完成照片接口使用任务行锁、`cleaning_task_completion_photos` receipt 和稳定 `step_key`，重复提交不重复替换记录 | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| 补品业务事务与稳定媒体对象 | `backend/scripts/tests/test_idempotency_submit_id_contract.ts` | 任务行锁、补品记录/任务状态/回执同事务，事务成功后才触发副作用；请求期不做结构检查；`media_id` 生成稳定清洁媒体 key | partial | `npm run test:idempotency-submit-id-contract --prefix backend` |
| R2 媒体引用与孤儿治理规则 | `backend/scripts/tests/test_r2_media_governance.ts` | 识别 URL/key 引用、区分业务前缀、仅老且未引用对象进入候选；默认无可删除临时前缀，删除必须精确授权 | sufficient | `npm run test:r2-media-governance --prefix backend` |
| 第五阶段跨层提交执行者约束 | `backend/scripts/tests/test_phase5_release_contract.ts` | 页面只入队、队列单 worker/稳定 ID/5xx 退避，后端事务锁和提交后副作用，E2E 写入需要非生产显式闸门 | partial | `npm run test:phase5-release-contract --prefix backend` |
| 本地媒体引用和孤儿清理 | `mz-cleaning-app-frontend/src/lib/localMediaHousekeeping.test.ts` | 嵌套队列引用、旧且未引用文件 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/localMediaHousekeeping.test.ts` |
| 媒体上传和本地/远端状态 | `mz-cleaning-app-frontend/src/lib/cleaningMedia.test.ts` | 上传失败、远端引用和重试 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/cleaningMedia.test.ts` |
| 钥匙媒体队列 | `mz-cleaning-app-frontend/src/lib/keyUploadQueue.test.ts` | 钥匙照片入队和恢复同步 | partial | `npm run test --prefix mz-cleaning-app-frontend -- src/lib/keyUploadQueue.test.ts` |
| 线下任务历史 public-base 读取 | `backend/scripts/tests/test_mzapp_task_photo_reference.ts` | 当前引用规范化；当前 public base 历史 URL 的安全 key、未知主机和路径穿越边界 | sufficient | `ts-node-dev --transpile-only scripts/tests/test_mzapp_task_photo_reference.ts`（在 backend） |
| 线下任务照片代理授权 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | manager、assignee、participant 与 outsider 的读取边界 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 线下任务照片精确关联 | `backend/scripts/tests/test_cleaning_media_image.ts` | `photo_urls` 当前任务关联、历史 URL 认证读取和缺失对象终态 | sufficient | `npm run test:cleaning-media-image --prefix backend` |
| 清洁任务照片上传人授权 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 代理精确匹配来源任务并允许准确上传人读取，其他用户仍拒绝 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 清洁任务照片上传人持久化 | `backend/scripts/tests/test_cleaning_media_image.ts` | 所有 cleaning-app 媒体保存路径记录认证上传人，代理读取记录的上传人和来源任务 | sufficient | `npm run test:cleaning-media-image --prefix backend` |
| 任务参与者统一照片读取 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | cleaner、inspector、assignee 读取同一可见任务的不同照片类型；未分配用户拒绝；挂钥匙视频专用角色规则不变 | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 问题反馈历史任务上下文 | `backend/scripts/tests/test_cleaning_media_image.ts` | 当前任务对请求用户可见、但与历史原任务不同时，唯一问题反馈记录可授权；当前任务不可见、无记录、任务或反馈歧义继续拒绝 | sufficient | `npm run test:cleaning-media-image --prefix backend` |
| 线下任务历史 URL 客户端认证构造 | `mz-cleaning-app-frontend/src/lib/cleaningMedia.test.ts` | 仅显式 offline task context 且含 `work_task_id` 的历史 HTTPS 引用走认证代理 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningMedia.test.ts` |
| 线下任务历史 URL 缩略图与预览 | `mz-cleaning-app-frontend/src/components/CleaningMediaPreview.test.tsx` | 缩略图和预览复用同一代理和任务上下文 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/components/CleaningMediaPreview.test.tsx` |
| 线下任务历史 URL 页面上下文 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 顶部任务照片的缩略图与预览显式进入 offline 认证读取 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/TaskDetailScreen.test.tsx` |
| 移动端稳定引用响应 | `mz-cleaning-app-frontend/src/lib/api.test.ts` | 记录 `remoteReference` 并兼容 URL | sufficient | `npm run test -- --runInBand --no-cache src/lib/api.test.ts`（在 mobile） |
| 移动端终态读取边界 | `mz-cleaning-app-frontend/src/lib/cleaningMediaCache.test.ts` | 403/404 终态与网络重试 | sufficient | `npm run test -- --runInBand --no-cache src/lib/cleaningMediaCache.test.ts`（在 mobile） |
| 移动端缩略图失败可见性 | `mz-cleaning-app-frontend/src/components/CleaningMediaImage.test.tsx` | 403/404 显示终态原因；临时读取错误显示重试入口 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/components/CleaningMediaImage.test.tsx` |

### 验证策略

- **移动端队列修改：** 对应 queue/page/API tests + mobile typecheck/lint。
- **后端媒体聚合修改：** 先做只读 payload/任务 ID 核对；涉及写测试时确认非生产数据库。
- **补品幂等修改：** 复用已有 receipt 表；构建、事务/锁/启动 warmup/稳定媒体 key 源码契约和移动端请求传参已验证，真实数据库回滚/重复请求/并发及 R2 覆盖验证待非生产环境。
- **R2 治理修改：** 纯治理规则和 dry-run 盘点工具已验证；真实 R2/数据库盘点、引用覆盖复核和任何删除均未执行，默认不允许删除。
- **第五阶段发布准备：** 跨层源码契约、队列 5xx 退避和稳定 ID 持久化测试已验证；真实非生产 E2E、真机/EAS 和真实 R2 覆盖验证仍需单独执行。
- **跨层修改：** 媒体类型、业务保存结果、客户端状态和本地清理顺序一起验证。
- **发布前：** `npm run check:full`，并单独记录未执行的真实设备/EAS 验证。

### 最后验证

- **CRL：** root/CRL-20261003-001
- **Commit：** not committed
- **日期：** 2026-10-03

### 相关 CRL

- CRL-20260704-011：移动端检查照片弱网待同步修复
- CRL-20260704-012：移动端本地媒体空间自动治理
- CRL-20260723-006：弱网视频提交与检查照片完成状态解耦
- CRL-20260724-010：任务详情展示补品填报照片与弱网状态
- CRL-20260725-008：移动端退房标记刷新保留与合并卡 payload 修复
- CRL-20260726-002：补品提交队列唯一执行者与草稿媒体断点状态
- CRL-20260726-003：补品业务提交 submit_id 幂等保护
- CRL-20260726-004：补品后端事务、启动预热与稳定媒体对象
- CRL-20260726-005：R2 媒体引用盘点与孤儿回收闸门
- CRL-20260726-006：第五阶段跨层回归与发布前写入闸门
- CRL-20260728-001：移动端房号确认、遥控器合拍与检查后清洁问题追加
- CRL-20260811-009：线下任务历史公共基址照片认证读取（root/mobile pair）
- root/CRL-20261002-005：移动端任务照片上传人精确读取权限。
- root/CRL-20261003-001：任务参与者统一照片可见性与问题反馈历史任务上下文修复。
- root/CRL-20261009-001 与 mobile/CRL-20261009-001：稳定媒体条件创建、挂钥匙业务 receipt 与持久化队列 ID 配套修复。

### 非保护范围

- 媒体缩略图尺寸、卡片布局和普通文案微调。
- 不改变保存确认和清理时机的图片展示组件重构。

## FR-006：挂钥匙视频与检查补品通知的角色边界

- **维护责任范围：** backend / mobile
- **最后审查日期：** 2026-07-25
- **状态：** active

### 业务保护规则

- 普通 `cleaner` 不得从 `/mzapp/work-tasks` payload 获得 `lockbox_video_url`，也不得在任务详情渲染挂钥匙视频。
- `cleaning_inspector`、`cleaner_inspector`、`admin`、`offline_manager` 和 `customer_service` 可以继续查看挂钥匙视频。
- 挂钥匙照片、挂钥匙视频、检查补品和补货凭证相关通知不得发送给普通 `cleaner`。
- 通知策略的默认收件人使用检查参与人；额外用户、额外组和显式收件人不能绕过普通清洁员排除规则。
- 已有的 `available_actions` 权限和 password-only 上传动作不因本保护规则改变。

### 跨层适用范围

- **后端：** work-tasks payload 媒体字段、通知策略默认模板、角色解析和最终收件人过滤。
- **客户端：** 移动端任务详情视频渲染和角色防御性判断。
- **入口：** 任务列表/详情、通知中心和通知深链接。
- **一致性：** 服务端 payload 与通知收件人是权威结果；客户端不能通过缓存或本地角色回退重新显示视频。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 后端挂钥匙视频角色能力 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 普通 cleaner/staff 为 false；检查员、兼任检查员和管理角色为 true | sufficient | `npm run test:mzapp-media-visibility --prefix backend` |
| 通知默认模板与普通 cleaner 过滤 | `backend/scripts/tests/test_app_notification_policies.ts` | 挂钥匙/补品默认走检查参与人；普通 cleaner 和未知账号被过滤；兼任检查员保留 | sufficient | `npm run test:app-notification-policies --prefix backend` |
| 移动端详情视频渲染 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 普通 cleaner 不显示视频；允许角色列表由后端角色能力测试覆盖 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tasks/TaskDetailScreen.test.tsx` |

### 验证策略

- **backend 修改：** 运行媒体角色测试、通知策略测试和 backend build；`check:backend` 纳入两个 contract test。
- **mobile 修改：** 运行任务详情 targeted test，并执行 mobile typecheck/lint/test。
- **跨层修改：** 同时核对后端角色能力、payload 投影、通知最终收件人和客户端渲染。
- **发布前：** `npm run check:full`、Registry/ledger audit；不执行生产数据写入。

### 最后验证

- **CRL：** CRL-20260725-023
- **Commit：** root `83a9073`；mobile `ab3cf11`
- **日期：** 2026-07-25

### 相关 CRL

- CRL-20260725-015：已挂钥匙任务保留单一完成状态并支持只读查看检查照片
- CRL-20260725-019：检查照片本机就绪后才允许视频并支持客人到达豁免
- CRL-20260725-021：修复检查与补品保存的超长幂等 ID失败

### 非保护范围

- 视频编码、缩略图尺寸、卡片布局和普通文案微调。
- 历史已发送通知的撤回或批量删除。
- 不改变 `upload_access_video` 的执行权限和 password-only 业务流程。

## FR-007：管理移动端工作情况历史读取与仓库钥匙时间

- **维护责任范围：** mobile（复用既有任务、交接和钥匙只读 API）
- **最后审查日期：** 2026-07-28
- **状态：** active

### 业务保护规则

- 只有 admin、线下经理在管理模式可见“工作情况”；模块初始必须收起，收起时不得读取工作情况任务或员工交接记录。
- 展开后的工作情况必须以当前所选日期为唯一查询日期，复用既有历史任务和交接记录；不可只因进入周/月视图就继续展示今天的数据。
- 当前页面可按日期缓存成功读取的结果以避免重复访问；不得预取历史日期或新增后台轮询。手动下拉刷新必须使该页面缓存失效并重新读取。
- 从历史工作情况进入交接详情时，必须带同一所选日期；不创建新的不可变快照、表或写入。
- MSQ 仓库钥匙最近事件必须清楚区分：当天为“谁借出 HH:mm”、昨天为“昨天 谁借出 HH:mm”、更早为明确日期和时间；不得把前一天及更早记录标作“最近”。

### 跨层适用范围

- **后端依赖：** 既有按日期任务、交接记录和仓库钥匙事件读取结果。
- **客户端：** 管理模式卡片的收起状态、日期切换、会话缓存、交接详情导航和钥匙事件文案。
- **入口：** 移动端任务页的今天/本周/本月日期选择与 MSQ 仓库钥匙卡。
- **一致性：** 历史数据以既有服务端记录为准；页面缓存不改变服务端数据且手动刷新后必须失效。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 默认收起、展开读取、历史日期和页面缓存 | `mz-cleaning-app-frontend/src/screens/tabs/TasksScreen.test.tsx` | admin 初始不调用工作情况读取；展开后读取当天；月视图选择上月日期后按该日期读取；回到已读当天不重复读取 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tabs/TasksScreen.test.tsx` |
| MSQ 钥匙最近事件日期语义 | `mz-cleaning-app-frontend/src/screens/tabs/TasksScreen.test.tsx` | 同一天、昨天和更早事件分别生成正确的借出/归还人和时间文案 | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/screens/tabs/TasksScreen.test.tsx` |

### 验证策略

- **移动端修改：** 运行任务页聚焦测试、typecheck、lint 和按钮规范审计。
- **读取行为修改：** 核对收起时无读取、展开后请求参数和历史日期参数；不调用生产写接口。
- **发布前：** `npm run check:full`，并在真机确认周/月日期切换与 MSQ 文案。

### 最后验证

- **CRL：** CRL-20260728-002
- **Commit：** not yet
- **日期：** 2026-07-28

### 相关 CRL

- CRL-20260728-002：管理端历史工作情况与 MSQ 钥匙时间语义

### 非保护范围

- 任务状态、交接内容、钥匙借还权限或仓库钥匙数据本身的修改。

## FR-008：员工 Photo ID 与签证资料的水印、存储与私有隔离

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-10-16
- **状态：** active

### 业务保护规则

- Photo ID 与签证资料仅支持图片上传；不引入 PDF、OCR 或证件识别流程。
- 两类图片必须在服务端上传时写入同一段整版、重复倾斜水印：`仅用于MZ Property（ABN：42 657 925 365）记录,不做任何其他用途。` / `For the records of MZ Property (ABN: 42 657 925 365) only, not for other purpose.`；客户端本地原图预览也必须覆盖等价整版水印，不能以右下角单点水印代替。
- Photo ID 与签证图片缩略图可打开只读、等比的全屏大图；大图必须支持 1x–4x 双指捏合缩放与放大后拖动查看局部，并可通过关闭按钮、背景或系统返回关闭。全屏层不得新增下载、替换、删除、上传、保存或权限能力。
- 签证资料只保留“已上传”存在标记和 Visa Grant Number；既有本地个人资料缓存中的地址或 key 必须归一化为存在标记，不能使资料页崩溃或把字段误写为其他用户的数据。
- `GET /users/me` 只返回当前用户的 `photo_id_uploaded` / `visa_document_uploaded`，不返回对象 URL 或 storage key；图片字节只能由认证的 `GET /users/me/profile-documents/:type` 读取，响应禁止共享缓存。通讯录和任务列表等非个人资料入口不得返回或展示 Photo ID、签证文件地址、Visa Grant Number。
- Web 人员结算列表始终不得返回 Photo ID、签证文件存在状态或 Visa Grant Number；人员详情与私有文件字节必须同时满足有效角色包含 `admin` / `finance_staff` 之一和独立权限 `personnel_settlements.profile_documents.view`。其他角色即使被自定义授予该权限，也不得收到字段、能力标记或文件字节。
- Web 私有读取只接受目标用户和目标类型严格匹配的 `mzapp/profile-documents/<owner>/<type>/...` 引用，必须在返回字节前成功写入不含号码、对象引用或内容的查看审计；对象不存在返回 404、存储不可用返回 503、审计失败关闭读取。响应不得暴露 storage key、原始引用、公开 URL 或预签名 URL。
- Web 只能在详情响应含后端权威能力标记且用户点击“查看”后认证读取文件；临时 blob URL 必须在预览替换、弹窗/抽屉关闭或组件卸载时撤销，不提供显式下载入口。
- 服务端仅接受当前用户、对应证件类型的 `mzapp/profile-documents/<owner>/<type>/...` 私有引用；上传必须由服务端分配该 key 并强制匹配水印类型，不能写入任意 URL 或其他用户的对象键。
- 图片上传成功不等于资料保存成功：上传结果必须通过 `/users/me` 落到当前用户的对应字段；失败时不得把失败的本地预览当成已存档资料。

### 跨层适用范围

- **后端：** `/mzapp/upload` 的资料水印模式、`users` 字段初始化、自助资料 schema 与 `/users/me` 读写；`/finance/settlements/profiles` 的列表/详情字段裁剪和私有证件读取审计。
- **Web：** 费用结算“人员与费用规则”详情的权威能力门槛、按需认证读取、图片/PDF 内嵌预览与 blob 生命周期。
- **客户端：** 个人资料页的图片选择、本地预览水印、远程水印文件预览、Visa Grant Number 编辑和个人资料缓存迁移。
- **入口：** 移动端“我 → 个人信息 → 编辑资料”；Web“费用结算 → 人员与费用规则 → 资料详情”。
- **一致性：** 服务端生成的水印文件是最终存档；本地覆盖层仅用于尚未被服务端处理的即时预览。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 自助字段、私有读取和整版水印模式 | `backend/scripts/tests/test_profile_compliance_document_contract.ts` | 校验 presence flags、认证私有 reader、owner/type key 校验、三个 schema 初始化入口和两种水印模式 | sufficient | `npm run test:profile-compliance-document --prefix backend` |
| Web 角色 + 专用权限双门槛、字段裁剪、严格私有 key 与审计 | `backend/scripts/tests/test_personnel_profile_documents_admin_contract.ts` | admin/finance_staff 有效角色可继续按权限授权；其他角色即使自定义获权仍拒绝；列表/无权详情不含敏感字段或能力标记；授权详情和文件端点固定 owner/type、no-store、先审计后返回 | sufficient | `npm run test:personnel-profile-documents-admin --prefix backend` |
| Web 详情敏感字段与权威能力标记裁剪 | `backend/scripts/tests/test_personnel_settlement_phase1.ts` | 未授权序列化不含 Photo ID/签证字段或能力标记；授权序列化返回 synthetic presence/grant number 与明确能力标记 | sufficient | `npm run test:personnel-settlement-phase1 --prefix backend` |
| Web 认证按需读取、错误分流与临时 URL 生命周期 | `frontend/src/app/finance/settlements/profileDocumentPreview.test.ts` | 只使用认证 Blob API；页面只按后端能力标记显示整段资料；安全映射 401/403/404/503/空响应；关闭和替换时释放 object URL | sufficient | `npm run test --prefix frontend -- --coverage.enabled=false src/app/finance/settlements/profileDocumentPreview.test.ts && npm run build --prefix frontend` |
| 资料页签证字段、水印、上传和缩放大图 | `mz-cleaning-app-frontend/src/screens/me/ProfileEditScreen.test.tsx` | 合规角色可见 Visa Grant Number/签证图片上传；Photo ID 与签证均传入专属水印模式、显示本地整版水印，并可打开/关闭 1x–4x 缩放大图 | partial | `npm run test -- --runInBand --no-cache src/screens/me/ProfileEditScreen.test.tsx` |
| 本地资料缓存字段持久化 | `mz-cleaning-app-frontend/src/lib/profileStore.test.ts` | 证件 URL/key 只持久化为 `uploaded` 标记，Visa Grant Number 仍可恢复 | partial | `npm run test -- --runInBand --no-cache src/lib/profileStore.test.ts` |

### 验证策略

- **backend 修改：** 执行资料合约测试和 TypeScript 编译；真实对象存储上传仅在非生产测试账号、无真实证件时单独验证。
- **Web 修改：** 执行角色/权限合同、资料序列化、按需预览单测、全量 lint/test/build；发布前另以无真实证件的隔离测试账号验证 admin、finance_staff 和获权自定义角色的 200/403 边界。
- **mobile 修改：** 执行资料页和缓存定向测试、typecheck、lint、按钮规范审计；真机检查本地原图与服务端返回图的整版水印。
- **安全验证：** 仅核对 `users/me` 自助接口与通讯录选择字段；不得在日志、测试夹具或截图中放入真实证件、签证号或访问令牌。
- **发布前：** Registry/ledger audit；不执行生产资料写入。

### 最后验证

- **CRL：** root/CRL-20261016-003
- **Commit：** not committed
- **日期：** 2026-10-16

### 相关 CRL

- root/CRL-20260819-003：Photo ID/Visa presence-only API、owner/type 私有 key 与认证 reader
- mobile/CRL-20260819-003：presence-only cache、认证文档显示与专属上传元数据
- root/CRL-20261016-003：Web 人员结算资料详情的 admin/finance_staff 双门槛、按需私有读取与审计候选

### 非保护范围

- OCR、签证有效期识别、自动审批、批量导出和证件内容变更。
- 头像上传、银行资料规则、普通个人资料字段和认证权限模型的重构。
- 历史记录不可变快照、数据归档或新的报表统计。

## FR-009：固定支出月度快照完整性

- **维护责任范围：** web / backend recurring payments
- **最后审查日期：** 2026-11-03
- **状态：** active

### 业务保护规则

- 对于已启用、当月到期的固定支出模板，若该月份不存在快照，Web 自动补建必须包含固定金额、按营收百分比及金额为 `0` 的模板，不能只处理按营收百分比模板。
- 已存在且已付款的按营收百分比快照不得被页面自动补建逻辑重新计算；已存在但未付款的按营收百分比快照仍可按既有流程刷新。
- 房源营收以 `property_expenses.fixed_expense_id + month_key` 的月度快照为权威，不能以当前模板金额替代历史月度结果。
- 自动补建只处理当前月；历史月份缺失快照必须通过受控回填单独处理，避免浏览历史月份时产生写入。

### 跨层适用范围

- **Web：** `/finance/recurring` 在当前月筛选到期模板后调用既有 `ensure-snapshot`。
- **后端：** `POST /recurring/payments/:id/ensure-snapshot` 负责幂等创建月度快照，并由月度快照读取接口提供房源营收数据。
- **入口：** 固定支出页面、房源营收页面。
- **一致性：** 后端快照是历史支出的权威记录；前端仅决定哪些当前月模板需要请求补建。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 缺快照固定支出补建筛选 | `frontend/src/lib/recurringPaymentRules.test.ts` | 固定金额和金额为零的缺快照模板会补建；已有固定快照不重建 | sufficient | `npm run test --prefix frontend -- --run src/lib/recurringPaymentRules.test.ts` |
| 按营收百分比已付款保护 | `frontend/src/lib/recurringPaymentRules.test.ts` | 缺快照或未付款快照可处理；已付款快照不重新计算 | sufficient | `npm run test --prefix frontend -- --run src/lib/recurringPaymentRules.test.ts` |

### 验证策略

- **Web 修改：** 运行月度快照筛选单测、frontend lint 与 production build。
- **生产修复：** 在代码部署后，先做 2026-07 目标模板预览，再只对缺失快照调用既有幂等补建接口并复核笔数、金额和零金额快照数。
- **发布前：** Registry/ledger audit、独立发布审查；不通过浏览历史月份触发生产写入。

### 最后验证

- **CRL：** root/CRL-20261103-003
- **Commit：** not committed
- **日期：** 2026-11-03；固定支出候选、并发幂等快照、完整 Web / Root / 配对 Mobile 门禁已验证，生产历史快照补建未执行。

### 相关 CRL

- CRL-20260803-003：恢复固定支出缺失月度快照的补建筛选。
- root/CRL-20261103-003：在当前 Dev 基线恢复普通及零金额固定支出候选，并保持已付款 Referral 不刷新与历史月份不自动补建。

### 非保护范围

- 固定支出模板的金额、付款方式、启停状态和历史已存在快照的批量重算。
- 除 2026-07 已确认缺失范围外的生产历史数据回填。

## FR-010：维修完工投影与房源反馈私有图片读取

- **维护责任范围：** backend / web / mobile
- **最后审查日期：** 2026-10-07
- **状态：** active

### 业务保护规则

- 维修执行人通过服务端专用完成动作保存的完工照片、备注和未完成原因，必须同步到同一 `work_tasks` 来源投影；不得恢复通用工单 `mark` 接口来绕过维修状态机。
- 管理者通过 `manager_complete` 提交审核或 `review_approved` 关闭时，必须保存已有分派人员或明确提交且经校验的实际维修人员；没有实际维修人员时服务端必须拒绝，不能仅靠网页必填规则。
- 对历史 `pending_review` 且无分派人员的内部维修，管理员选择审核关闭或填写扣款方式触发自动审核时，网页必须显示实际维修人员并随 `review_approved` 原子提交。
- `completed_at` 是房东支付维修自动费用的会计入账日期；通用 `property_maintenance` 编辑不得写入，必须由 `manager_complete`、内部 `review_approved` 或已关闭内部记录的 `correct_completion` 专用管理动作受权限和审计约束地写入。已关闭记录的网页管理者可直接编辑完成信息，页面代为提交固定审计原因；API 调用仍必须带原因。`correct_completion` 锁定源记录，并和自动费用同步置于同一事务；关联自动费用已被人工覆盖时必须以 `409 maintenance_auto_expense_manual_override` 拒绝，不能部分保存日期或照片。历史待审核记录在审核关闭时填写的日期必须原子保存后再生成费用。
- 已关闭记录的实际完成日期、实际维修人员、维修后照片和维修备注对拥有既有管理权限的用户可直接编辑；每次保存自动生成修正事件并保留前后值。维修后照片仍至少保留一张，普通报修字段、金额和扣款方式不得与该修正在同一次保存混合提交。网页必须比较打开记录时的规范化普通字段值和当前表单值，不能用表单初始化后的 touched 状态误拦截仅修改完成日期的修正。
- 移动端房源反馈中，真实 `assignee_id` 对应的维修执行人、拥有 `property_maintenance.workflow.manage` 的维修管理员、admin/offline manager 可在未关闭且未取消记录上补充维修后照片和说明；创建人不因报修者身份获得完工证据权限，非分派用户不得写入。这类普通 PATCH 不得赋值 `status`、`review_status` 或 `completed_at`；已关闭记录仅限维修管理权限/admin 走带原因、审计事件和幂等键的 `correct_completion` 修正。
- 网页维修详情与编辑抽屉必须复用同一套维修后照片解析：当权威 `completion_photo_urls` 为空数组或空 JSON、历史 `repair_photo_urls` 仍有照片时，两处都显示该历史照片，不能因空数组真值而隐藏已保存照片。
- 维修列表/详情读取、费用编辑、创建、完成、审核关闭、MZapp `work_tasks` 与维修 `property-feedbacks` 读取/排序、task-center 维修投影/分派、维修分享链接和维修 PDF 生成/排队及自动费用写入路径不得执行 `CREATE`、`ALTER` 或索引 DDL；相关维修、`work_tasks`、`maintenance_share_links` 结构和历史 `photo_urls` 兼容转换只由受控迁移 `20260903_maintenance_runtime_schema` 完成。每个上述请求路径都先只读核对 migration marker，缺标记时返回 `503 maintenance_runtime_schema_not_ready`，不能仅依赖启动预热；路由本地 catch 必须保留该 503，不能误转为通用 500，也不能吞掉断言后继续查询或写入。独立的清洁/检查、task-center layout、`public_access` 与 `pdf_jobs` schema 保持各自契约，不得扩大 maintenance marker 的含义。
- 已保存的内部维修完工图片只能从未删除的真实房源维修记录精确匹配；外部维修完工图片只允许管理角色或当前被分配的 `maintenance_staff` 读取。
- 缩略图、预览和原图都必须通过认证的 `/cleaning-app/media/image` 读取；客户端不得使用 R2 直链或把本地未保存预览当作已保存证据。
- 历史 `property_deep_cleaning` 记录中的 `deep-cleaning/...` 与 `deep-cleaning-upload/...` 私有引用，只能在唯一、未删除且关联真实房源的深清记录精确匹配后进入同一认证代理；错误、未关联、歧义、已删除或未认证读取保持 `403`，不能降级为 R2 直链。
- `property_maintenance` 的 `pending_review` 源状态是权威状态：任务中心陈旧的 `assigned` 同步不得回退它，`GET /mzapp/work-tasks` 必须投影规范化源状态。维修前照片字段必须在旧缓存详情只刷新一次后显示，并保留同一任务上下文给认证代理。
- 管理员审核退回维修时，源记录必须回到 `pending_assignment`，原维修人员、分派时间、分派人、开始时间、预计完成时间和内部完成日期必须在同一事务中解除；`work_tasks` 投影同步为无执行人的 `todo` 且不得保留旧排期。退回原因和上一轮维修照片继续保留为审核证据，网页不得因为这些未变化的旧照片自动再次提交审核，也不得要求退回时当场选择下一位维修人员。
- 网页维修分派的 `photo_urls` 参数保持 PostgreSQL `text[]`，不得按完成照片的 `jsonb` 绑定。
- 任务中心中的 `property_maintenance` 卡片可按既有查看权限读取单条详情，并将历史 JSON 形式的报修内容规范为可读文本，分区展示报修与维修后照片；必须复用既有认证媒体读取组件和 `Image.PreviewGroup`，不得新增原始 URL 回退、通用媒体权限或写操作。

### 跨层适用范围

- **后端：** 维修审核退回状态写入、`maintenanceWorkflowStore` 任务投影、已关闭维修的受控完成信息修正、自动费用事务同步，以及 `cleaning_app` 媒体归属与授权代理。
- **客户端：** Web 维修记录的审核退回动作、已关闭维修的受控修正入口、Web 维修/反馈详情、任务中心维修详情与移动端房源反馈只使用认证媒体 URL；移动端 OTA 不属于本根仓发布单元。
- **入口：** Web 维修编辑抽屉的审核退回、已关闭维修修正、维修完成/未完成动作、审核关闭、历史深清反馈列表/详情、任务中心房源待办详情，以及相册缩略图和全屏预览。
- **一致性：** 服务端以源维修记录、分配关系和角色决定状态及图片读取；审核退回后的任务中心投影必须跟随源状态，涉及会计日期的状态后修正必须和自动费用同步一起提交，客户端不自行扩大权限。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 完工字段投影、实际维修人员与关闭后修正 | `backend/scripts/tests/test_maintenance_workflow_actions.ts` | 维修任务投影在冲突更新时同步完工照片、备注和原因；关闭必须有实际维修人员；已关闭修正仅限管理者、保留至少一张后照片且走专用动作，网页直接编辑会自动留下审计原因 | sufficient | `npm run test:maintenance-workflow-actions --prefix backend` |
| 审核退回待分派 | `backend/scripts/tests/test_maintenance_workflow_actions.ts` | `review_rejected` 回到 `pending_assignment`，原分派、开始时间、排期和内部完成日期被清空，任务投影不保留旧排期，并保留上一轮关键上下文到审计事件 | sufficient | `npm run test:maintenance-workflow-actions --prefix backend` |
| Web 退回与旧照片防误提交 | `frontend/src/lib/maintenanceWorkflowActions.test.ts` | 拒绝审核请求只提交决定、原因和幂等键，不要求维修人员；未变化的旧照片不视为新一次完成提交 | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceWorkflowActions.test.ts --coverage.enabled=false` |
| 关闭后修正 Web 请求与普通字段隔离 | `frontend/src/lib/maintenanceWorkflowActions.test.ts` | 专用修正动作发送实际完成日期、实际维修人员、维修后照片、备注、原因与幂等键，不走通用 PATCH；表单初始化的既有金额和扣款方式不得阻止仅修改完成日期，真实普通字段变更必须被识别并隔离保存 | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceWorkflowActions.test.ts --coverage.enabled=false` |
| 网页详情/编辑维修后照片兼容 | `frontend/src/lib/maintenanceFeedbackMedia.test.ts` | 合并权威完成照片与历史 `repair_photo_urls`；权威数组为空时仍回退到历史照片，供详情和编辑抽屉共同使用 | partial | `npm run test --prefix frontend -- --run src/lib/maintenanceFeedbackMedia.test.ts --coverage.enabled=false` |
| 维修运行时 schema 边界 | `backend/scripts/tests/test_maintenance_workflow_schema_contract.ts` | marker 迁移拥有维修/工单/分享链接结构；关闭、task-center 维修投影/分派、分享和 PDF 路径在任何写入前只做 readiness，并保留受控 503，不得运行 runtime DDL | sufficient | `npm run test:maintenance-workflow-schema --prefix backend` |
| 自动费用 schema 边界与会计日期修正 | `backend/scripts/tests/test_maintenance_auto_expense.ts` | 自动费用路径只做 readiness 检查，不得运行 runtime DDL；关闭后会计日期修正与费用同步同事务，人工覆盖时拒绝部分更新 | sufficient | `npm run test:maintenance-auto-expense --prefix backend` |
| 完工图片认证读取 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 内部真实房源精确匹配、外部维修单分配/角色授权和私有代理读取 | partial | `npm run test:mzapp-media-visibility --prefix backend` |
| 历史深清服务端认证读取 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 深清的三个持久化字段与项目 before/after 保留精确关联；两个历史前缀仅进入既有唯一关联和认证授权分支 | partial | `npm run test:mzapp-media-visibility --prefix backend` |
| 历史深清 Web 认证读取 | `frontend/src/lib/maintenanceFeedbackMedia.test.ts` | `deep-cleaning/`、`deep-cleaning-upload/` 的 Web 详情读取认证代理，不回退为原始 URL | sufficient | `npm run test --prefix frontend -- --run src/lib/maintenanceFeedbackMedia.test.ts --coverage.enabled=false` |
| 历史深清 Mobile 认证读取 | `mz-cleaning-app-frontend/src/lib/cleaningMedia.test.ts` | 两个历史前缀的移动端缩略图和预览携带认证信息与任务上下文，不回退为原始 URL | sufficient | `npm run test --prefix mz-cleaning-app-frontend -- --runInBand --no-cache src/lib/cleaningMedia.test.ts` |
| 维修源状态与前照片类型 | `backend/scripts/tests/test_maintenance_workflow_actions.ts` | `text[]` 前照片绑定和待审核状态不回退 | sufficient | `npm run test:maintenance-workflow-actions --prefix backend` |
| 维修详情缓存前照片回填 | `mz-cleaning-app-frontend/src/screens/tasks/TaskDetailScreen.test.tsx` | 旧详情缓存只刷新一次并显示前照片 | sufficient | `npm run test -- --runInBand --no-cache src/screens/tasks/TaskDetailScreen.test.tsx`（在 mobile） |
| 任务中心维修详情可读摘要 | `frontend/src/app/task-center/taskCenterDisplay.test.ts` | 历史 `details` 的 `content`、`description` 等 JSON 字段被规范为可读报修内容；图片仍由现有认证媒体组件读取 | partial | `npm run test --prefix frontend -- --coverage.enabled=false src/app/task-center/taskCenterDisplay.test.ts` |
| 维修后补录角色/状态权限 | `backend/scripts/tests/test_mzapp_media_visibility.ts` | 覆盖真实执行人、维修管理权限、admin、非关联用户和 assigned/pending-review/closed/cancelled capability 矩阵 | sufficient | `DATABASE_URL='' ./node_modules/.bin/ts-node-dev --transpile-only scripts/tests/test_mzapp_media_visibility.ts` |
| 维修后补录字段与工作流隔离 | `backend/scripts/tests/test_property_feedback_access_contract.ts` | 校验完工字段白名单、事务锁、拒绝码，以及普通 PATCH 不赋值状态/复核/完成时间 | sufficient | `DATABASE_URL='' ./node_modules/.bin/ts-node-dev --transpile-only scripts/tests/test_property_feedback_access_contract.ts` |
| 移动端补录与关闭后修正交互 | `mz-cleaning-app-frontend/src/screens/tasks/FeedbackFormScreen.test.tsx` | 初始展示、payload 隔离、失败重试不重传、取消、保存重开、幂等修正和并发锁 | sufficient | `npm run test -- --runInBand --no-cache src/screens/tasks/FeedbackFormScreen.test.tsx`（在 mobile） |

### 验证策略

- **代码验证：** 运行后端完成投影、审核退回待分派、关闭后修正/费用原子性、schema marker/无 runtime DDL、Web/Mobile 认证读取回归、后端与前端 TypeScript 编译、feature registry 与 ledger audit。
- **集成验证：** 仅在明确确认的非生产环境中，以执行人、管理角色及非关联账号验证内部/外部图片的缩略图、预览、原图和 403 边界。
- **发布后：** 在真实 TestFlight 维修任务执行“相册选图 → 标记完成 → 重新打开任务 → 缩略图/大图”，不对生产数据做额外测试写入。

### 最后验证

- **CRL：** root/CRL-20260903-008, root/CRL-20260903-009, root/CRL-20260904-002, root/CRL-20260904-003, root/CRL-20261007-002
- **Commit：** not committed
- **日期：** 2026-10-07

### 相关 CRL

- CRL-20260806-006：维修执行人专用动作当前 Dev 契约重基线。
- root/CRL-20260903-008：维修关闭 schema migration/readiness、实际维修人员强制与未完成原因投影修复。
- root/CRL-20260904-003：已关闭维修完成日期、实际维修人员、维修后照片与备注的受控修正及房东支付自动费用同步。
- CRL-20260807-007（mobile）：维修详情专用动作路由与认证图片展示。
- root/CRL-20260817-002、mobile/CRL-20260817-002：历史深清私有媒体前缀兼容与认证读取。
- root/CRL-20260825-002：任务中心检查分派与维修详情展示。
- root/CRL-20260904-002：维修审核退回待分派并解除旧分派。
- root/CRL-20261007-002：移动端维修记录补录维修后图文的执行人/管理员权限、无状态修改普通 PATCH 与关闭后专用修正边界。

### 非保护范围

- 历史生产数据回填、R2 对象物理删除，以及 R2 ACL/公开读取策略；已关闭维修的修正不改变金额、扣款方式、审核结论或费用的人工覆盖值。

## FR-014：Airbnb 邮件订单解析、固定清洁费与跨年日期

- **维护责任范围：** backend / web
- **最后审查日期：** 2027-01-02
- **状态：** active

### 业务保护规则

- Airbnb 订单邮件中的入住和退房日期若带四位年份，必须以该年份为准，不得依赖邮件月份或客户端时区猜测。
- 未带年份时，必须以邮件头在 `Australia/Melbourne` 的当地日历日为基准：日期严格早于邮件当天才进入下一年；同日或之后的日期仍为邮件当年。
- 解析前必须校验日历日期；无效日期不得被 JavaScript 自动归一化为另一月份或年份。
- 无年份且成功解析的日期必须保留原始文本并写入 `year_inferred=true`，使后续审计可区分推断和显式日期。
- Airbnb 已确认/已变更订单邮件必须优先从实际订单日期卡片提取入住和退房；页面中较早出现但不含日期的 `Check-in details` 等说明文字不得阻断后续真实日期字段的解析。
- 英文 Airbnb 日期必须同时支持 `weekday day month` 与 `weekday month day` 两种顺序，并在 HTML 内联标签拆分日期或邮件仅有纯文本正文时保持同一显式年份、跨年推断和住晚一致性规则。
- 失败邮件列表 GET 必须是纯查询；读取列表不得隐式修改 raw 邮件状态或写入已解决订单标记，状态推进必须由显式写入流程承担。
- MZ-202：Gmail 默认关闭，仅显式启用后按独立账号连接，腾讯账号沿用原服务。增量同步和日期定位均不得串用凭据。不同账号可以使用相同 UID，保留旧空账号记录、Message-ID 和订单确认码去重。失败列表选房、单条和批量入库均须保留行身份，无法唯一定位时不得猜选。
- Airbnb 中文 `订单已确认` / `新预订已确认`、已更改和已取消主题必须与英文模板进入同一订单分类链路；不得因收件箱语言设置而被当作非订单邮件跳过。
- 中文订单正文必须解析客人名、房源名、入住/退房日期、住晚、邮件原始清洁费和收入；邮件原始清洁费仅作为解析审计，不得直接写入订单业务金额。中文房型后缀不得污染既有房源名匹配。
- 新导入订单的业务清洁费必须按房源资料中的房型固定计算：studio 85、一房 90、两房一卫 125、两房两卫 135、三房不区分卫生间 220、当前唯一四房三点五卫 280（AUD）。最终金额必须等于邮件收入金额减固定清洁费，并据此计算平均晚价。
- 房源匹配成功但房型无法唯一映射到固定清洁费时，自动导入和人工解析都必须停止建单并返回人工处理；不得回退使用邮件清洁费或猜测房型。
- 邮件收入金额缺失、无效或不大于零时必须转人工并停止建单；不得先把缺失值折算为零后再扣清洁费生成负净收入。
- 邮件同步必须在房源和金额校验前仅按 Airbnb 确认码识别既有订单并跳过，不得因同步来源标签或房源归属变化漏判重复，也不得借由既有“零金额补写”路径修改历史订单金额；历史金额统一修改必须走后续独立核验与分批迁移。
- 入住和退房必须从全部候选中组成唯一、合法且与已解析住晚一致的区间；重复同日期标签可去重，缺日期、日期倒置、住晚冲突或多组冲突候选不得写入 `confirmed` 订单。
- 上述日期不完整或冲突时，导入记录必须以稳定错误码（如 `CHECKIN_DATE_NOT_FOUND`）失败并保留解析审计；不得创建订单或投递清洁同步任务。
- 真正的非订单邮件必须落为数据库约束允许的 `status=skipped`、`reason=not_matched`，并以 `error_code=not_whitelisted` 保留诊断；审计更新失败必须使本次同步显式失败，不能静默停留在 `scanned`。
- 对已入库的高置信历史记录，修复只能在固定候选数、住晚一致性、任务锁定和目标日期冲突预检均通过后执行；修复不得直接更新 `cleaning_tasks`，必须投递既有清洁同步队列。

### 跨层适用范围

- **后端：** Airbnb 邮件主题分类、英文/中文正文解析、房源房型映射、固定清洁费与最终金额计算、同步项审计、订单写入字段、受控订单年份修复脚本和清洁同步队列。
- **客户端：** 管理端订单页继续显示服务端存储日期，不自行补年份或覆盖服务器值。
- **入口：** 邮件同步导入、历史订单受控修复、订单管理列表和详情。
- **一致性：** 入住、退房和 nights 必须保持同一住宿区间；`price` 保留邮件收入原值，`cleaning_fee` 取房型固定值，`net_income = price - cleaning_fee`；任务日期由现有同步 worker 从订单重新投影。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 中文订单主题、正文和非订单审计 | `backend/scripts/tests/test_airbnb_localized_email.ts` | 中文已确认/已更改/已取消主题，英文兼容，非订单拒绝；中文客人、房源后缀、跨年日期、住晚、金额和允许的审计三元组 | sufficient | `npm run test:airbnb-localized-email --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| 固定清洁费、缺失金额转人工与历史订单不自动改金额 | `backend/scripts/tests/test_order_fixed_cleaning_fee.ts` | 覆盖全部已确认房型费率；邮件即使写入不同清洁费也按房源房型重算最终金额；未知房型和缺失收入不建单；自动导入仅按确认码跨 source/房源优先判重；单笔/批量人工解析也在房型/金额校验前跳过重复订单；不执行零金额补写 | sufficient | `npm run test:order-fixed-cleaning-fee --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| 缺失年份的年界、双英文日期顺序、HTML/纯文本正文、显式年份、日期卡片与失败列表只读性 | `backend/scripts/test_email_year_rule.ts` | 12 月到 1 月、1 月到 12 月、8 月确认次年 2 月、UTC 与 Australia/Melbourne 日界不同、闰年 2 月 29 日、4 月 31 日拒绝；day-month / month-day、跨标签、重复日期块、纯文本、跨年与住晚一致性；`Check-in details` 在前、缺入住/退房、住晚冲突；失败列表 GET 源码契约禁止写语句 | sufficient | `npm run test:email-year-rule --prefix backend`（由 root `check:fast` / `check:backend` / `check:full` 执行） |
| 遗留年份推断调用点 | `backend/scripts/test_infer_year.ts` | 年初、年末和同年未来日期都按下一次出现日期解析 | partial | `./backend/node_modules/.bin/ts-node --transpile-only backend/scripts/test_infer_year.ts` |
| 历史订单修复前置安全 | `backend/scripts/repair_airbnb_email_year_rollover.ts` | 默认只读；固定候选数；住晚、已锁任务、目标日期冲突和 apply 双重确认 | partial | `./backend/node_modules/.bin/ts-node --transpile-only backend/scripts/repair_airbnb_email_year_rollover.ts` |

### 验证策略

- MZ-202 独立专项（未接入自动门禁）：在 backend 目录以 node -r ts-node/register/transpile-only --test 分别执行 scripts/tests/test_mz202_imap_routing.cjs、scripts/tests/test_mz202_raw_account_pg.cjs 和 ../frontend/scripts/order-email-recovery-browser-qa.cjs。路由使用模拟 IMAP，后两项各需独立空白本机 PG 和归属标识。网页验证实际订单页与路由末端，不覆盖登录中间件、真实邮箱或下游调度。
- **代码验证：** 执行固定清洁费、中文模板、日期规则/日期卡片回归、后端 TypeScript no-emit 编译与 build、Registry/ledger audit 和 diff 检查。
- **中文模板生产预检：** 仅用只读 IMAP 和只读数据库查询验证目标邮件及同模板小范围样本可完整解析、房源可唯一匹配、日期/住晚一致且无重复订单；预检不得写订单、推进游标或输出客户信息。
- **生产预检：** 只读重跑严格候选查询，确认候选数、住晚、任务锁定和日期冲突均符合已批准的固定值；不得输出客户信息或数据库连接信息。
- **生产修复：** 只在代码已部署且另行批准的精确写入操作中，使用 `--apply --expected-count=<approved-count> --acknowledge-cleaning-jobs` 与环境确认；随后确认同步队列完成和订单/任务日期一致。

### 最后验证

- **CRL：** root/CRL-20261002-007
- **Commit：** not committed
- **日期：** 2026-10-02

### 相关 CRL

- CRL-20260816-001：Airbnb 邮件订单缺失年份跨年解析与受控修复（root）
- CRL-20260820-001：Airbnb 邮件日期卡片漏解析与失败闭环（root）
- CRL-20260930-001：Airbnb 中文订单邮件同步与非订单审计闭环（root）
- root/CRL-20261002-007：新订单固定清洁费和最终金额计算规则；历史订单迁移另行分批核验与修改。
- root/CRL-20270102-001：多账号邮箱路由与失败邮件手动入库隔离，未启用生产 Gmail。

### 非保护范围

- 带显式年份的第三方订单、非 Airbnb 邮件来源、前端自行猜测日期、批量重建全部清洁任务、生产邮件补扫/补单，以及任何历史订单范围判定、取消/退款过滤或数据迁移。

## FR-016：报销凭证认证媒体读取

- **维护责任范围：** backend / mobile（专用报销凭证媒体路由）
- **最后审查日期：** 2026-08-17
- **状态：** active

### 业务保护规则

- 已提交的报销凭证图片只能通过凭证 ID、图片 ID 和当前认证用户读取；客户端不得把 `expense_receipt_images.url`、`first_image_url` 或对象存储 URL 直接交给 `Image`。
- 服务端必须先解析未删除的 `expense_receipts` 记录、精确匹配其 `expense_receipt_images.id`，并在读取对象字节前复用既有凭证权限：凭证提交者须拥有记录所含全部 scope 的 `view.self`；`admin`、`finance_staff`、`customer_service` 保留既有财务详情读取权限。
- 图片 ID 不属于请求凭证、无权限读者或不被认可的存储引用必须返回 `403 forbidden_media`，且不得访问对象存储；已授权且精确关联的对象缺失返回 `404 media_not_found`。
- 未提交的上传仅可用当前设备的临时本地 URI 预览；未关联草稿不得调用凭证认证读取路由，也不得回退到裸 URL。保存、重置或移除后必须清除该临时预览映射。
- 认证响应必须是私有、不可复用缓存；不得复用 `/cleaning-app/media/image`、不得放宽 R2 ACL，也不迁移既有历史对象。
- 凭证图片 GET 是读取路径：不得调用 `ensureMzappExpenseReceiptSchema()` 或发出任何 DDL。缺少既有凭证 schema 是独立部署/迁移问题，读取请求不得以自建表或改表绕过。

### 跨层适用范围

- **后端：** `expense_receipts`、`expense_receipt_images` 的精确关联，`GET /mzapp/expense-receipts/:receiptId/images/:imageId` 和 R2/历史 `/uploads` 的只读兼容读取。
- **客户端：** `ExpenseCenterScreen` 的新建草稿、我的记录缩略图、详情缩略图和全屏查看器。
- **入口：** 移动端“我 → 支出中心”。
- **一致性：** 数据库的凭证-图片行与当前认证权限是字节读取唯一权威；R2 对象存在不等于可被客户端直接读取。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 凭证-图片精确关联、四类授权角色、越权/错误图片 403、对象缺失 404、读取路径零 DDL | `backend/scripts/tests/test_mzapp_expense_receipt_media_contract.ts` | 仅绑定 `127.0.0.1` 的 Express 路由夹具验证读者必须先通过记录关联和权限，只有允许请求到达 R2，并拒绝 `CREATE` / `ALTER` | sufficient | `npm run test:expense-receipt-media-contract --prefix backend`（由 root `check:backend` / `check:full` 执行） |
| 认证源构造与草稿/已保存读取边界 | `mz-cleaning-app-frontend/src/lib/expenseReceiptMedia.test.ts` | 认证 header、凭证图片路径与缺失上下文拒绝；页面裸 URL 分支另由 source audit 覆盖 | partial | `npm run test -- --runInBand --no-cache src/lib/expenseReceiptMedia.test.ts`（在 mobile） |

### 验证策略

- **代码验证：** root `check:backend` / `check:full` 必须运行后端凭证媒体契约；另运行移动端凭证媒体测试、两端 typecheck、Registry/ledger audit 和 diff 检查。
- **发布后：** 用凭证提交者、admin、finance_staff、customer_service 与无关角色依次验证我的记录缩略图、详情缩略图和大图；只读取已有测试凭证，不创建或修改生产财务数据。
- **存储验证：** 对已授权而对象丢失的历史记录预期得到 404，不以公开 URL或放宽 ACL 绕过。

### 最后验证

- **CRL：** root/CRL-20260820-003；paired mobile/CRL-20260817-007
- **Commit：** not committed
- **日期：** 2026-08-20

### 相关 CRL

- root/CRL-20260817-004：报销凭证认证读取与移动端临时预览边界。
- mobile/CRL-20260817-004：凭证专用认证 source 与 temporary-only 草稿预览。
- root/CRL-20260817-007、mobile/CRL-20260817-007：凭证图片 GET 的无 DDL 读取边界与私有媒体契约登记。
- root/CRL-20260820-003：将既有 root 凭证媒体契约接入完整质量链，并通过 isolated root `check:full` 复核。

### 非保护范围

- 旧版 `/mzapp/expenses`、网页 `expense_invoices` 和报表附件的媒体迁移；它们须以独立来源审计处理。
- R2 ACL 修改、历史对象复制/删除、生产财务数据回填或任何公开下载能力。

## FR-019：房源代付收账日历与月末付款风险分离

- **维护责任范围：** backend / web
- **最后审查日期：** 2026-09-01
- **状态：** active

### 业务保护规则

- 付款截止日必须是账单所属月的真实最后一天；系统不得把“30 号”当作所有月份的固定日期。
- 待处理日历的事件日期按 `实际收到账单日 > 预计收到账单日 > 无日期` 决定。没有实际或预计收账日的账单必须进入待安排计数，不得被虚构为月底事项。
- 已付账单不得出现在待处理收账日历；它们只保留在既有已付记录中。
- 实际到账日优先于预计到账日，且未付款账单在该优先日期已过时必须成为 `payment_overdue`；此规则不依赖金额已确认。已付账单不能逾期。
- 月历格子只能展示当天实际/预计到账的汇总和清晰的逾期数量；不得把无日期、未确认账单批量集中到月末，也不得把同一逾期账单复制到月末。
- 月历首尾可见的相邻月份日期也必须按其真实到账日显示摘要和逾期；点击该日期必须打开原账单，而不是复制成当前月份账单。
- 当天处理区必须服务端分页、可按房源/收费公司/账号搜索、保留对应 `month_key`，并使用与左侧队列一致的完整账单卡片；逾期卡片必须排在当天其他卡片之前，不能用窄表格截断日期或状态。

### 跨层适用范围

- **后端：** `GET /recurring/property-payables/workbench` 的月末和日历元数据，新增只读 `/calendar` 与 `/calendar-day`，以及既有确认账单/上传发票/登记支付接口使用的账单月份。
- **客户端：** `/finance/property-payables` 既有处理队列、月历和右侧当天卡片面板；模板及房源详情对月末截止日的文案。
- **入口：** 待处理与日历视图、当天“处理”按钮、已有账单详情抽屉、已付记录。
- **一致性：** 收账事件日、付款风险日和账单所属月是不同字段；客户端不使用 `due_date` 重新推导日历事件日。

### 测试映射

| 保护点 | 测试文件 | 测试场景 | 覆盖状态 | 执行命令 |
|---|---|---|---|---|
| 账单月真实最后一天、实际优先、预计兜底、到账日已过即未付款逾期、无日期不落月末、已付不进待处理日历 | `backend/scripts/tests/test_property_payable_bill_dates.ts` | 2 月及 31 日 clamp；实际日期覆盖预计日期；仅预计日期可排期；实际/预计到账日的逾期边界；无日期/已付返回 `unscheduled` | not-wired | `./node_modules/.bin/ts-node-dev --transpile-only scripts/tests/test_property_payable_bill_dates.ts` (in `backend`) |
| 新日历 API 与现有页面的类型集成 | `frontend/src/app/finance/property-payables/page.tsx` | 月度摘要按到账日期标示逾期；可见的上/下月格子同时读取其真实月份摘要，点击后按原 `month_key` 打开；当天服务端分页/搜索、同左侧的完整卡片和跨月操作路径由 production build 检查 | partial | `npm run build --prefix frontend` |

### 验证策略

- **代码验证：** 日期纯规则测试、后端 TypeScript 构建、前端生产构建、registry/ledger 审计和 diff 检查。
- **非生产集成：** 使用授权测试账号建立三笔独立账单：仅预计日、预计后填实际日、无日期；确认它们分别显示在预计日、实际日和待安排。将当前日期推进到到账日之后，核对未付款卡片变红并优先；查看相邻月份时，核对首尾可见的上/下月格子保留该日期的同一摘要及可点击账单；再登记支付，核对逾期消失。
- **生产：** 不得为验证本规则创建、确认、上传或支付真实账单；任何历史数据修复均需单独只读预览和明确写入授权。

### 最后验证

- **CRL：** CRL-20260901-001
- **Commit：** not committed
- **日期：** 2026-09-01

### 相关 CRL

- CRL-20260701-011：房源代付模板日期规则简化
- CRL-20260710-003：房源代付预计收账日可空与保存后建议项
- CRL-20260901-001：房源代付按收账日期分布的现有日历优化（root）

### 非保护范围

- 模板的付款方式、收款账户、发票存储、已付历史、支付权限和历史账单批量补日期；任何生产账单的确认、上传、付款或数据修复。

## FR-054 — Mobile exact-ID follow-up reads

- The four property follow-up domains use the same authorization and action projection as the dated task list. Anonymous requests fail; wrong-scope and missing rows are indistinguishable.
- Exact reads use the work-task ID as a query predicate; ordinary cleaning, wide history, and unrelated task pools must not run. GET cannot mutate production/activity state.
- Regression: `node -r ts-node/register/transpile-only scripts/tests/test_work_task_exact_detail.ts` from `backend`. The paired mobile release must verify exact notification routing, completion, permissions, and weak-network return in Dev.
