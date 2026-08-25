import { projectOrganizationTree } from './dataAdapter.js';

const branchDefinitions = [
  {
    id: 'source',
    name: '货源组织团伙',
    leader: ['沈砚', '货源组织团伙负责人'],
    members: [
      {
        id: 'channel',
        person: ['林舟', '货源渠道负责人'],
        children: [
          {
            id: 'upstream',
            person: ['秦睿', '上游联络负责人'],
            children: [
              ['丁澄', '货源信息联络'],
              ['柳臻', '品类信息记录'],
              ['柯远', '供货时间核对'],
              ['温岚', '联络信息整理'],
            ],
          },
          { id: 'category', person: ['蒋宁', '品类记录'] },
          { id: 'order', person: ['顾辰', '订单传递'] },
          { id: 'verify', person: ['宋研', '货源信息核验'] },
        ],
      },
      { id: 'document', person: ['周岚', '货源信息核验'] },
      { id: 'paperwork', person: ['许川', '单证整理'] },
      { id: 'inventory', person: ['高屿', '货品清点'] },
    ],
  },
  {
    id: 'transport',
    name: '运输调度团伙',
    leader: ['苏锐', '运输调度团伙负责人'],
    members: [
      {
        id: 'dispatch',
        person: ['陆遥', '车辆调度负责人'],
        children: [
          {
            id: 'schedule',
            person: ['魏宁', '班次协调负责人'],
            children: [
              ['汪呈', '车辆信息记录'],
              ['陶安', '班次时间核对'],
              ['沈谦', '驾驶人员联络'],
              ['章远', '调度信息传递'],
            ],
          },
          { id: 'record', person: ['罗隽', '运输记录'] },
          { id: 'handoff', person: ['陈锋', '接驳协调'] },
          { id: 'route-note', person: ['叶岑', '路线记录'] },
        ],
      },
      { id: 'route', person: ['郑青', '路线联络'] },
      { id: 'shipping', person: ['贺闻', '船务联络'] },
      { id: 'site', person: ['唐沐', '现场接应'] },
    ],
  },
  {
    id: 'storage',
    name: '仓储中转团伙',
    leader: ['方卓', '仓储中转团伙负责人'],
    members: [
      {
        id: 'warehouse',
        person: ['马骁', '仓库联络负责人'],
        children: [
          {
            id: 'inbound',
            person: ['周衡', '入库协调负责人'],
            children: [
              ['纪川', '到货时间记录'],
              ['卢晟', '入库数量核对'],
              ['白屿', '库位信息整理'],
              ['乔宁', '入库单据传递'],
            ],
          },
          { id: 'yard', person: ['何澜', '场地联络'] },
          { id: 'count', person: ['莫凡', '库存统计'] },
          { id: 'transfer', person: ['梁川', '中转协调'] },
        ],
      },
      { id: 'outbound', person: ['石磊', '出库记录'] },
      { id: 'sorting', person: ['袁嘉', '包装分拣'] },
      { id: 'handover', person: ['夏舟', '交接记录'] },
    ],
  },
  {
    id: 'finance',
    name: '资金结算团伙',
    leader: ['邓萧', '资金结算团伙负责人'],
    members: [
      {
        id: 'ledger',
        person: ['林致', '账目归集负责人'],
        children: [
          {
            id: 'settlement',
            person: ['胡安', '结算联络负责人'],
            children: [
              ['程弈', '款项信息记录'],
              ['秦朗', '结算时间核对'],
              ['安禾', '费用凭证整理'],
              ['岳宁', '账目差异登记'],
            ],
          },
          { id: 'review', person: ['彭越', '款项核对'] },
          { id: 'voucher', person: ['谢宁', '凭证整理'] },
          { id: 'expense', person: ['王晟', '费用统计'] },
        ],
      },
      { id: 'cashflow', person: ['杜颖', '资金流转记录'] },
      { id: 'account', person: ['赵维', '账户联络'] },
      { id: 'reconcile', person: ['冯琪', '账目复核'] },
    ],
  },
  {
    id: 'liaison',
    name: '对外联络团伙',
    leader: ['严铎', '对外联络团伙负责人'],
    members: [
      {
        id: 'contact',
        person: ['韩澈', '外部联系负责人'],
        children: [
          {
            id: 'message',
            person: ['罗骁', '信息传递负责人'],
            children: [
              ['袁致', '联络记录整理'],
              ['魏然', '人员信息核对'],
              ['苏衡', '往来信息传递'],
              ['林昊', '日常联络登记'],
            ],
          },
          { id: 'meeting', person: ['段宁', '人员接洽'] },
          { id: 'peripheral', person: ['邵川', '外围协调'] },
          { id: 'call', person: ['贺屿', '电话联络'] },
        ],
      },
      { id: 'client', person: ['唐隽', '客户联络'] },
      { id: 'notice', person: ['顾怀', '信息转达'] },
      { id: 'daily', person: ['江越', '日常联络'] },
    ],
  },
];

/**
 * 画布卡片使用精简角色，完整角色仍保留在 role 与右侧研判面板中。
 * 这里只去掉重复的“团伙”字样，不改变人员职责语义。
 */
function toCardRole(role = '') {
  return role.replaceAll('团伙', '').replace(/负责人$/, '负责');
}

function buildMember(team, member) {
  const [name, role] = member.person;
  const children = (member.children || []).map((child, index) => {
    const normalized = Array.isArray(child)
      ? { id: `leaf-${index + 1}`, person: child }
      : child;
    return buildMember(team, normalized);
  });
  const node = {
    id: `${team.id}-${member.id}`,
    name,
    role,
    cardRole: toCardRole(role),
    bio: `${team.name} · ${role}。当前内容为虚构演示数据。`,
  };
  if (children.length) node.children = children;
  return node;
}

/**
 * 标准单根五层树：根节点 5 个直属组，每个继续展开的父节点有 4 个子节点。
 * 为保证 1920 大屏上的全量研判可读性，并非让每一个叶节点继续指数分叉。
 */
export const organizationTree = {
  id: 'command',
  name: '韩峥',
  role: '组织总头目',
  cardRole: '组织总头目',
  isLeader: true,
  bio: '虚构演示中的组织总头目，位于组织树唯一根节点。',
  children: branchDefinitions.map((team) => ({
    id: `${team.id}-lead`,
    name: team.leader[0],
    role: team.leader[1],
    cardRole: toCardRole(team.leader[1]),
    clusterName: team.name,
    isClusterLeader: true,
    bio: `${team.name}负责人，直接隶属于组织总头目。当前内容为虚构演示数据。`,
    children: team.members.map((member) => buildMember(team, member)),
  })),
};

export function createGraphData(maxDepth = Infinity) {
  return projectOrganizationTree(organizationTree, { maxDepth });
}

/** 全部为虚构演示数据，不对应真实人员或案件。 */
export const graphData = createGraphData();

export const depthSummary = graphData.nodes.reduce((summary, node) => {
  summary[node.depth] = (summary[node.depth] || 0) + 1;
  return summary;
}, {});
