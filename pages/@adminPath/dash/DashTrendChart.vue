<template>
  <ChartContainer :config="chartConfig" class="h-80 min-h-65 w-full sm:h-95">
    <VisXYContainer :data="data" :margin="{ left: 8, right: 8, top: 12, bottom: 8 }">
      <VisArea
        :x="xAccessor"
        :y="createdOrdersAccessor"
        :color="chartConfig.createdOrders.color"
        :opacity="0.18"
        :line="true"
        :line-color="chartConfig.createdOrders.color"
        :line-width="2"
        curve-type="monotoneX"
      />
      <VisArea
        :x="xAccessor"
        :y="paidOrdersAccessor"
        :color="chartConfig.paidOrders.color"
        :opacity="0.15"
        :line="true"
        :line-color="chartConfig.paidOrders.color"
        :line-width="2"
        curve-type="monotoneX"
      />
      <VisAxis
        type="x"
        :x="xAccessor"
        :tick-format="formatAxisDate"
        :num-ticks="axisTickCount"
        :tick-line="false"
        :domain-line="false"
        :tick-text-hide-overlapping="true"
      />
      <VisAxis
        type="y"
        :y="createdOrdersAccessor"
        :tick-format="formatOrderCount"
        :num-ticks="5"
        :tick-line="false"
        :domain-line="false"
      />
      <ChartTooltip />
      <ChartCrosshair
        :x="xAccessor"
        :y="[createdOrdersAccessor, paidOrdersAccessor]"
        :color="crosshairColors"
        :template="tooltipTemplate"
      />
    </VisXYContainer>
  </ChartContainer>
</template>

<script lang="ts" setup>
// Unovis + d3 is the heaviest part of the dashboard bundle. This component is
// only mounted when the merchant expands 详细数据, so it loads async and the
// dashboard home (quick actions) paints without it.
import { VisArea, VisAxis, VisXYContainer } from "@unovis/vue";
import {
  ChartContainer,
  ChartCrosshair,
  ChartTooltip,
  ChartTooltipContent,
  componentToString,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatDashboardTrendDate, type DashboardOrderTrendPoint } from "@/lib/dashboard-trend";

const props = defineProps<{
  data: DashboardOrderTrendPoint[];
  axisTickCount: number;
  timezone: string;
}>();

const chartConfig = {
  createdOrders: { label: "新建订单", color: "#2563eb" },
  paidOrders: { label: "已支付订单", color: "#f97316" },
} satisfies ChartConfig;
const xAccessor = (point: DashboardOrderTrendPoint) => point.timestamp;
const createdOrdersAccessor = (point: DashboardOrderTrendPoint) => point.createdOrders;
const paidOrdersAccessor = (point: DashboardOrderTrendPoint) => point.paidOrders;
const crosshairColors = (_point: DashboardOrderTrendPoint, index: number) => index === 0
  ? chartConfig.createdOrders.color
  : chartConfig.paidOrders.color;
const tooltipTemplate = componentToString(chartConfig, ChartTooltipContent, {
  hiddenKeys: ["date", "timestamp"],
  labelFormatter: (value: number | Date) => formatDashboardTrendDate(Number(value), props.timezone, true),
});

function formatAxisDate(value: number | Date) {
  return formatDashboardTrendDate(Number(value), props.timezone);
}

function formatOrderCount(value: number | Date) {
  const count = Number(value);
  return Number.isInteger(count) ? String(count) : "";
}
</script>
