<template>
  <section class="flex w-full flex-col gap-6">
    <AdminPageHeader />

    <div v-if="silentRefreshFailures >= 2" role="alert" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      <span>订单自动刷新连续失败 {{ silentRefreshFailures }} 次，列表可能不是最新状态，请检查网络。</span>
      <Button variant="outline" size="sm" :disabled="loading" @click="loadOrders">立即刷新</Button>
    </div>

    <!-- 手机端：卡片式订单列表 -->
    <div class="flex flex-col gap-3 md:hidden">
      <div class="flex gap-2">
        <Input v-model="filters.query" class="h-11 flex-1" placeholder="按订单号/订单码搜索" @keyup.enter="resetAndLoad" />
        <Button class="h-11 shrink-0 px-5" @click="resetAndLoad">查询</Button>
      </div>
      <div class="flex gap-2">
        <Button class="h-11 flex-1" :variant="filters.awaitingConfirmation ? 'default' : 'outline'" @click="toggleFilter('awaitingConfirmation')">待确认到账</Button>
        <Button class="h-11 flex-1" :variant="filters.awaitingDelivery ? 'default' : 'outline'" @click="toggleFilter('awaitingDelivery')">待发货</Button>
        <Button class="h-11 flex-1" :variant="filters.status === 'CANCELLED' ? 'default' : 'outline'" @click="toggleCancelledFilter">已取消</Button>
        <Button variant="outline" class="h-11 shrink-0" :disabled="loading" @click="loadOrders"><RefreshCwIcon :class="loading ? 'animate-spin' : ''" />刷新</Button>
      </div>
      <p v-if="appliedFilters.status === 'CANCELLED'" class="text-xs text-muted-foreground">「已取消」只过滤当前页的已关闭订单（服务端暂不支持按取消筛选），翻页可继续找；总数为已关闭订单数。</p>
      <p v-if="!orders.length" class="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">没有符合条件的订单。</p>
      <article v-for="row in sortedOrders" :key="row.id" class="rounded-xl border bg-card p-4 shadow-sm">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-xs text-muted-foreground">{{ row.paymentProvider === 'MANUAL_QR' ? '订单码' : '订单号' }}</p>
            <p class="font-mono text-xl font-bold tracking-wide">{{ row.paymentProvider === 'MANUAL_QR' ? row.shortCode : row.orderNo }}</p>
          </div>
          <Badge :variant="row.awaitingConfirmation || row.awaitingDelivery ? 'destructive' : statusVariant(row.status)">{{ row.awaitingConfirmation ? '待确认到账' : row.awaitingDelivery ? '待发货' : row.cancelledAt ? '已取消' : statusLabel(row.status) }}</Badge>
        </div>
        <dl class="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <div class="col-span-2 min-w-0"><dt class="text-xs text-muted-foreground">商品</dt><dd class="truncate font-medium">{{ row.productName }}<span v-if="row.skuName" class="text-muted-foreground"> · {{ row.skuName }}</span></dd></div>
          <div><dt class="text-xs text-muted-foreground">金额</dt><dd class="font-semibold">{{ row.amount }}</dd></div>
          <div><dt class="text-xs text-muted-foreground">发货</dt><dd>{{ row.cancelledAt || row.status === 'CLOSED' ? '—' : deliveryLabel(row.deliveryStatus) }}</dd></div>
          <div class="col-span-2"><dt class="text-xs text-muted-foreground">时间</dt><dd class="text-muted-foreground">{{ formatDate(row.createdAt) }}</dd></div>
        </dl>
        <Button v-if="row.status === 'PENDING' && row.paymentStatus === 'UNPAID'" class="mt-4 h-12 w-full text-base font-semibold" :variant="row.paymentProvider === 'MANUAL_QR' && !row.awaitingConfirmation ? 'outline' : 'default'" :disabled="replenishingOrderId === row.id" @click="openReplenish(row)">{{ replenishingOrderId === row.id ? '处理中...' : row.paymentProvider === 'MANUAL_QR' ? (!row.awaitingConfirmation ? '买家未声明付款 · 确认到账' : row.deliveryType === 'MANUAL' || row.deliveryType === 'EXPRESS' ? '确认到账' : '确认到账并自动发货') : '补单' }}</Button>
        <p v-if="row.paymentProvider === 'MANUAL_QR' && row.status === 'PENDING' && row.paymentStatus === 'UNPAID' && !row.awaitingConfirmation" class="mt-1 text-xs text-muted-foreground">买家还没点「我已付款」，先核对收款记录再确认。</p>
        <Button v-if="row.awaitingDelivery && row.status !== 'CLOSED' && !row.cancelledAt" class="mt-4 h-12 w-full text-base font-semibold" :disabled="delivering" @click="row.deliveryType === 'SUPPLIER' ? retrySupplierOrder(row.id) : openDelivery(row)">{{ row.deliveryType === 'SUPPLIER' ? '重试供应商发货' : '去发货' }}</Button>
        <div class="mt-2 flex gap-2">
          <Button variant="outline" class="h-11 flex-1" @pointerdown="prefetchDetail(row.id)" @mouseenter="prefetchDetail(row.id)" @click="showDetail(row.id)">查看详情</Button>
          <Button v-if="row.status === 'PENDING'" variant="ghost" class="h-11 shrink-0 text-muted-foreground" @click="openCloseDialog(row)">关闭</Button>
        </div>
      </article>
      <Pagination :total="total" :page="page" :page-size="pageSize" :page-size-options="[10, 20, 50, 100]" @update:page="changePage" @update:page-size="changePageSize" />
    </div>

    <div class="hidden md:block">
      <AdminDataTable :columns="columns" :rows="orders" row-key="id" empty-text="没有符合条件的订单。" selectable :selected-keys="selectedIds" :row-selectable="selectableOrder" @update:selected-keys="selectedIds = $event">
        <template #toolbar>
          <div class="flex flex-wrap items-center gap-2">
            <Input v-model="filters.query" class="h-8 w-56" placeholder="按订单号/订单码搜索" @keyup.enter="resetAndLoad" />
            <Select :model-value="filters.status || 'ALL'" @update:model-value="filters.status = $event === 'ALL' ? '' : $event as OrderStatusFilter"><SelectTrigger size="sm" class="w-36 shrink-0"><SelectValue placeholder="全部订单状态" /></SelectTrigger><SelectContent><SelectItem value="ALL">全部订单状态</SelectItem><SelectItem value="PENDING">待支付</SelectItem><SelectItem value="PAID">已支付</SelectItem><SelectItem value="DELIVERED">已完成</SelectItem><SelectItem value="CLOSED">已关闭</SelectItem><SelectItem value="CANCELLED">已取消</SelectItem><SelectItem value="FAILED">发货失败</SelectItem></SelectContent></Select>
            <Select :model-value="filters.deliveryStatus || 'ALL'" @update:model-value="filters.deliveryStatus = $event === 'ALL' ? '' : $event as Order['deliveryStatus']"><SelectTrigger size="sm" class="w-36 shrink-0"><SelectValue placeholder="全部发货状态" /></SelectTrigger><SelectContent><SelectItem value="ALL">全部发货状态</SelectItem><SelectItem value="NOT_DELIVERED">待发货</SelectItem><SelectItem value="DELIVERING">发货中</SelectItem><SelectItem value="DELIVERED">已发货</SelectItem><SelectItem value="FAILED">发货失败</SelectItem></SelectContent></Select>
            <div class="w-64 shrink-0"><DateRangePicker v-model="dateRange" /></div>
            <Button size="sm" :variant="filters.awaitingConfirmation ? 'default' : 'outline'" @click="toggleFilter('awaitingConfirmation')">待确认到账</Button><Button size="sm" :variant="filters.awaitingDelivery ? 'default' : 'outline'" @click="toggleFilter('awaitingDelivery')">待发货</Button>
            <Button size="sm" @click="resetAndLoad">查询</Button>
            <Button variant="outline" size="sm" @click="resetFilters">重置</Button>
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <span v-if="selectedIds.length" class="text-sm text-muted-foreground">已选 {{ selectedIds.length }} 条</span>
            <Button variant="outline" size="sm" class="border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" :disabled="loading" @click="requestBulkDelete"><Trash2Icon />批量删除</Button>
            <Button v-if="appliedFilters.status === 'CLOSED' && total > 0" variant="outline" size="sm" class="border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" :disabled="loading" @click="openActionDialog('DELETE_FILTERED')"><Trash2Icon />删除全部已关闭 ({{ total }})</Button>
            <Button v-if="appliedFilters.status === 'PENDING' && total > 0" variant="outline" size="sm" class="border-orange-500/30 text-orange-600 hover:border-orange-500/50 hover:bg-orange-500/10 hover:text-orange-600 dark:text-orange-400" :disabled="loading" @click="openActionDialog('CLOSE_PENDING')"><BanIcon />关闭全部待支付 ({{ total }})</Button>
            <Button variant="outline" size="sm" :disabled="loading" aria-label="刷新" title="刷新" @click="loadOrders"><RefreshCwIcon :class="loading ? 'animate-spin' : ''" />刷新</Button>
          </div>
          <p v-if="appliedFilters.status === 'CANCELLED'" class="w-full text-xs text-muted-foreground">「已取消」只过滤当前页的已关闭订单（服务端暂不支持按取消筛选），翻页可继续找；总数为已关闭订单数。</p>
        </template>
        <template #cell-orderNo="{ row }"><span class="font-mono text-xs">{{ row.orderNo }}</span><span v-if="row.paymentProvider === 'MANUAL_QR'" class="mt-0.5 block text-xs text-muted-foreground">订单码 <span class="font-mono font-semibold text-foreground">{{ row.shortCode }}</span></span></template>
        <template #cell-productName="{ row }"><div class="flex flex-col gap-0.5"><span class="font-medium">{{ row.productName }}</span><span v-if="row.skuName" class="text-xs text-muted-foreground">{{ row.skuName }}</span></div></template>
        <template #cell-quantity="{ value }"><span>{{ value }}</span></template>
        <template #cell-deliveryType="{ value }"><span class="text-sm">{{ deliveryTypeLabel(value) }}</span></template>
        <template #cell-contactValue="{ value }"><span class="text-sm text-muted-foreground">{{ value || "-" }}</span></template>
        <template #cell-paymentProviderName="{ row }"><span class="text-sm">{{ row.paymentProviderNameSnapshot || row.paymentProvider }}<span v-if="row.paymentChannel" class="text-xs text-muted-foreground"> · {{ paymentChannelLabel(row.paymentChannel) }}</span></span></template>
        <template #cell-amount="{ row }">{{ row.amount }}</template>
        <template #cell-delivery="{ row }"><span v-if="row.cancelledAt || row.status === 'CLOSED'" class="text-muted-foreground">—</span><Badge v-else :variant="row.deliveryStatus === 'FAILED' ? 'destructive' : row.deliveryStatus === 'DELIVERED' ? 'default' : 'secondary'">{{ deliveryLabel(row.deliveryStatus) }}</Badge></template>
        <template #cell-status="{ row }"><Badge :variant="row.awaitingConfirmation || row.awaitingDelivery ? 'destructive' : statusVariant(row.status)">{{ row.awaitingConfirmation ? '待确认到账' : row.awaitingDelivery ? '待发货' : row.cancelledAt ? '已取消' : statusLabel(row.status) }}</Badge></template>
        <template #cell-createdAt="{ row }"><span class="whitespace-nowrap text-xs">{{ formatDate(row.createdAt) }}</span></template>
        <template #actions="{ row }"><div class="flex min-w-[22rem] justify-end gap-1"><Button variant="ghost" size="sm" @pointerdown="prefetchDetail(row.id)" @mouseenter="prefetchDetail(row.id)" @click="showDetail(row.id)">查看</Button><Button v-if="row.status === 'PENDING'" variant="ghost" size="sm" @click="openCloseDialog(row)">关闭</Button><Button v-if="row.status === 'PENDING' && row.paymentStatus === 'UNPAID'" variant="ghost" size="sm" :class="row.awaitingConfirmation ? 'font-semibold text-primary' : 'text-muted-foreground'" :title="row.paymentProvider === 'MANUAL_QR' && !row.awaitingConfirmation ? '买家还没点「我已付款」，先核对收款记录再确认' : undefined" :disabled="replenishingOrderId === row.id" @click="openReplenish(row)">{{ replenishingOrderId === row.id ? '处理中...' : row.paymentProvider === 'MANUAL_QR' ? (row.awaitingConfirmation ? '确认到账' : '未声明付款 · 确认到账') : '补单' }}</Button><Button v-if="row.paymentStatus === 'PAID' && row.deliveryStatus !== 'DELIVERED' && row.status !== 'CLOSED' && !row.cancelledAt" variant="ghost" size="sm" :disabled="delivering" @click="row.deliveryType === 'SUPPLIER' ? retrySupplierOrder(row.id) : openDelivery(row)">{{ row.deliveryType === 'SUPPLIER' ? '重试供应商发货' : '去发货' }}</Button></div></template>
        <template #pagination><Pagination :total="total" :page="page" :page-size="pageSize" :page-size-options="[10, 20, 50, 100]" @update:page="changePage" @update:page-size="changePageSize" /></template>
      </AdminDataTable>
    </div>

    <Dialog v-model:open="detailOpen">
      <DialogContent class="grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader class="border-b px-5 py-4 pr-16 sm:px-6 sm:py-5 sm:pr-20">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <div class="min-w-0">
              <DialogTitle>订单详情</DialogTitle>
              <DialogDescription v-if="detail" class="mt-1 break-all font-mono text-xs">{{ detail.order.orderNo }}</DialogDescription>
            </div>
            <div v-if="detail" class="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
              <Badge :variant="statusVariant(detail.order.status)">{{ detail.order.cancelledAt ? '已取消' : statusLabel(detail.order.status) }}</Badge>
              <Badge :variant="detail.order.paymentStatus === 'PAID' ? 'secondary' : 'outline'">{{ paymentLabel(detail.order.paymentStatus) }}</Badge>
              <Badge :variant="detail.order.deliveryStatus === 'FAILED' ? 'destructive' : detail.order.deliveryStatus === 'DELIVERED' ? 'secondary' : 'outline'">{{ deliveryLabel(detail.order.deliveryStatus) }}</Badge>
            </div>
          </div>
        </DialogHeader>

        <div v-if="detail" class="@container min-h-0 overflow-y-auto bg-muted/20 p-4 sm:p-6">
          <div class="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,1fr)] @3xl:gap-6">
            <div class="grid min-w-0 gap-4">
              <Card class="gap-0 py-0">
                <CardHeader class="border-b px-4 py-4 sm:px-5">
                  <CardTitle class="text-sm">订单信息</CardTitle>
                </CardHeader>
                <CardContent class="p-4 sm:p-5">
                  <dl class="grid gap-x-8 gap-y-5 text-sm sm:grid-cols-[minmax(0,1fr)_8rem]">
                    <div class="min-w-0">
                      <dt class="text-xs text-muted-foreground">商品</dt>
                      <dd class="mt-1 wrap-break-word font-medium">{{ detail.order.productNameSnapshot }}</dd>
                      <dd v-if="detail.order.productSkuNameSnapshot" class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><span>规格</span><Badge variant="outline" class="font-normal">{{ detail.order.productSkuNameSnapshot }}</Badge></dd>
                    </div>
                    <div>
                      <dt class="text-xs text-muted-foreground">数量</dt>
                      <dd class="mt-1 font-medium">{{ detail.order.quantity }}</dd>
                    </div>
                    <div>
                      <dt class="text-xs text-muted-foreground">优惠券</dt>
                      <dd class="mt-1 font-medium">{{ detail.order.discountCodeStr || "未使用" }}</dd>
                    </div>
                    <div>
                      <dt class="text-xs text-muted-foreground">支付渠道</dt>
                      <dd class="mt-1 font-medium">{{ detail.order.paymentProviderNameSnapshot || detail.order.paymentProvider }}{{ detail.order.paymentChannel ? ` · ${paymentChannelLabel(detail.order.paymentChannel)}` : "" }}</dd>
                    </div>
                    <div>
                      <dt class="text-xs text-muted-foreground">订单金额</dt>
                      <dd class="mt-1 text-base font-semibold">{{ detail.order.amount }}</dd>
                    </div>
                    <div v-if="detail.order.paymentProvider === 'MANUAL_QR'">
                      <dt class="text-xs text-muted-foreground">订单码（付款备注）</dt>
                      <dd class="mt-1 font-mono text-base font-semibold">{{ detail.order.shortCode }}</dd>
                      <dd v-if="detail.order.buyerClaimedPaidAt" class="mt-0.5 text-xs font-medium text-destructive">买家已点「已付款」，待确认到账</dd>
                    </div>
                    <div v-if="detail.order.currency !== 'CNY'">
                      <dt class="text-xs text-muted-foreground">折合人民币</dt>
                      <dd class="mt-1 font-medium">{{ detail.order.baseAmount }}</dd>
                    </div>
                    <div v-if="detail.order.currency !== 'CNY'">
                      <dt class="text-xs text-muted-foreground">下单汇率</dt>
                      <dd class="mt-1 font-medium">1 CNY = {{ detail.order.exchangeRate }} {{ detail.order.currency }}</dd>
                    </div>
                    <div class="min-w-0 sm:col-span-2">
                      <dt class="text-xs text-muted-foreground">联系方式</dt>
                      <dd class="mt-1 wrap-break-word">{{ detail.order.contactType }} · {{ detail.order.contactValue || "-" }}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>

              <Card class="gap-0 py-0">
                <CardHeader class="border-b px-4 py-4 sm:px-5">
                  <CardTitle class="text-sm">收货信息</CardTitle>
                </CardHeader>
                <CardContent class="grid gap-5 p-4 text-sm sm:p-5">
                  <div v-if="detail.order.addressSnapshot" class="grid gap-4 leading-6 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-6">
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">收货人</p>
                      <p class="mt-1 wrap-break-word font-medium">{{ detail.order.addressSnapshot.recipientName }}</p>
                      <p class="wrap-break-word text-muted-foreground">{{ detail.order.addressSnapshot.phone }}</p>
                    </div>
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">收货地址</p>
                      <p class="mt-1 wrap-break-word">{{ detail.order.addressSnapshot.country }} {{ detail.order.addressSnapshot.province }} {{ detail.order.addressSnapshot.city }} {{ detail.order.addressSnapshot.district }} {{ detail.order.addressSnapshot.addressLine }}</p>
                      <p v-if="detail.order.addressSnapshot.postalCode" class="text-xs text-muted-foreground">邮编：{{ detail.order.addressSnapshot.postalCode }}</p>
                    </div>
                  </div>
                  <p v-else class="text-muted-foreground">此订单无需收货地址</p>
                  <dl class="border-t pt-5">
                    <div class="min-w-0">
                      <dt class="text-xs text-muted-foreground">买家备注</dt>
                      <dd class="mt-1 whitespace-pre-wrap wrap-break-word">{{ detail.order.buyerNote || "无" }}</dd>
                    </div>
                    <div v-if="detail.order.customFields.length" class="mt-5 min-w-0 border-t pt-5">
                      <dt class="text-xs text-muted-foreground">买家填写信息</dt>
                      <dd class="mt-2 grid gap-3">
                        <div v-for="field in detail.order.customFields" :key="field.id" class="min-w-0">
                          <p class="text-xs text-muted-foreground">{{ field.label }}</p>
                          <p class="mt-1 whitespace-pre-wrap wrap-break-word">{{ field.displayValue ?? field.value }}</p>
                        </div>
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            </div>

            <div class="grid min-w-0 gap-4">
              <Card class="gap-0 py-0">
                <CardHeader class="border-b px-4 py-4 sm:px-5">
                  <div class="flex items-center justify-between gap-3">
                    <CardTitle class="text-sm">发货内容</CardTitle>
                    <Badge variant="outline">{{ deliveryContents.length }} 条</Badge>
                  </div>
                </CardHeader>
                <CardContent class="p-4 sm:p-5">
                  <div v-if="deliveryContents.length" class="grid max-h-64 gap-2 overflow-y-auto">
                    <pre v-for="(content, index) in deliveryContents" :key="index" class="whitespace-pre-wrap wrap-break-word rounded-md border bg-muted/40 p-3 font-mono text-xs leading-5">{{ content }}</pre>
                  </div>
                  <p v-else class="text-sm text-muted-foreground">暂无成功发货内容</p>
                </CardContent>
              </Card>

              <Card class="gap-0 py-0">
                <CardHeader class="border-b px-4 py-4 sm:px-5">
                  <div class="flex items-center justify-between gap-3">
                    <CardTitle class="text-sm">支付日志</CardTitle>
                    <Badge variant="outline">{{ detail.payments.length }} 条</Badge>
                  </div>
                </CardHeader>
                <CardContent class="p-4 sm:p-5">
                  <div v-if="detail.payments.length" class="grid max-h-80 gap-3 overflow-y-auto">
                    <div v-for="item in detail.payments" :key="item.id" class="rounded-md border bg-muted/30 p-3 text-xs">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <time class="text-muted-foreground">{{ formatDate(item.createdAt) }}</time>
                        <Badge variant="outline" class="font-normal">{{ verifyStatusLabel(item.verifyStatus) }}</Badge>
                      </div>
                      <p class="mt-2 wrap-break-word font-medium leading-5">{{ item.message || item.eventType }}</p>
                    </div>
                  </div>
                  <p v-else class="text-sm text-muted-foreground">暂无支付日志</p>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="deliveryOpen" @update:open="onDeliveryOpenChange">
      <DialogContent class="grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0" @interact-outside.prevent @escape-key-down.prevent>
        <DialogHeader class="border-b px-6 py-5 pr-14">
          <DialogTitle>去发货</DialogTitle>
          <DialogDescription v-if="deliveryTarget" class="grid gap-1">
            <span class="font-medium text-foreground">{{ deliveryTarget.productName }}<span v-if="deliveryTarget.skuName" class="text-muted-foreground"> · {{ deliveryTarget.skuName }}</span></span>
            <span>订单码 <span class="font-mono font-semibold text-foreground">{{ deliveryTarget.shortCode }}</span> · 金额 {{ deliveryTarget.amount }} · 买家联系方式 {{ deliveryTarget.contactValue ? `${deliveryTarget.contactType} · ${deliveryTarget.contactValue}` : "未留" }}</span>
            <span>{{ isAutoDeliveryTarget ? "这是自动发货订单，不用手动填内容。" : "把进货拿到的账号、卡密或文字填进来，买家在订单查询页就能看到。" }}</span>
          </DialogDescription>
        </DialogHeader>
        <div class="min-h-0 overflow-y-auto px-6 py-5">
          <div v-if="isAutoDeliveryTarget" class="grid gap-2 rounded-lg border bg-muted/40 p-4 text-sm leading-6">
            <p class="font-medium">自动发货还没成功</p>
            <p class="text-muted-foreground">{{ deliveryTarget?.deliveryType === 'CARD_AUTO' ? "多半是可用卡密库存不足。先去补卡密库存，再点下面「重试自动发货」。" : "多半是固定发货内容没配好。先检查商品规格里的固定发货内容，再点下面「重试自动发货」。" }}处理好后点「重试自动发货」即可，不用在这里填任何内容。</p>
          </div>
          <label v-else class="grid gap-2 text-sm font-medium">发货内容 / 失败原因（标记发货失败时必填，买家可见）<Textarea v-model="deliveryContent" rows="8" class="min-h-40 w-full text-base" placeholder="发货时填账号 / 卡密 / 文字；标记失败时改填失败原因，买家能看到" /></label>
        </div>
        <DialogFooter class="flex flex-wrap border-t px-6 py-4"><Button v-if="!isAutoDeliveryTarget" :disabled="delivering" @click="requestCompleteDelivery">发货给买家</Button><Button v-if="isAutoDeliveryTarget" :disabled="delivering" @click="retryAutomatic">重试自动发货</Button><Button v-if="!isAutoDeliveryTarget" variant="destructive" :disabled="delivering" @click="requestMarkDeliveryFailed">标记发货失败</Button><Button variant="ghost" :disabled="delivering" @click="closeDelivery">取消</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="deliveryFailConfirmOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>确认标记发货失败？</DialogTitle>
          <DialogDescription>订单码 {{ deliveryTarget?.shortCode }} 将被标记为发货失败。失败原因「{{ deliveryContent.trim() }}」会显示给买家，请确认写得没问题。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="delivering" @click="deliveryFailConfirmOpen = false">再想想</Button>
          <Button variant="destructive" :disabled="delivering" @click="confirmMarkDeliveryFailed">{{ delivering ? "处理中..." : "确认标记失败" }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="deliveryConfirmOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>确认发货？</DialogTitle>
          <DialogDescription class="grid gap-2">
            <span>订单码 <span class="font-mono font-semibold text-foreground">{{ deliveryTarget?.shortCode }}</span> · {{ deliveryTarget?.productName }}<span v-if="deliveryTarget?.skuName"> · {{ deliveryTarget.skuName }}</span> · 金额 {{ deliveryTarget?.amount }}</span>
            <span>发货内容摘要（买家会看到全文）：</span>
            <span class="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-break-word rounded-md border bg-muted/40 p-3 font-mono text-xs leading-5 text-foreground">{{ deliveryContentSummary }}</span>
            <span>发错单就撤不回来了，确认订单码和内容对得上再发。</span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="delivering" @click="deliveryConfirmOpen = false">再检查一下</Button>
          <Button :disabled="delivering" @click="confirmCompleteDelivery">{{ delivering ? "发货中..." : "确认发货" }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="closeDialogOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>确认关闭这笔订单？</DialogTitle>
          <DialogDescription class="grid gap-2">
            <span>{{ closeTarget?.productName }} · 订单码 <span class="font-mono font-semibold">{{ closeTarget?.shortCode }}</span> · 金额 {{ closeTarget?.amount }}。关闭后买家不能再付款，预占的库存会释放。</span>
            <span v-if="closeTarget?.awaitingConfirmation" class="font-medium text-destructive">注意：买家已点「我已付款」，正在等你确认到账。关闭前请先核对微信/支付宝收款记录，确认没收到钱再关闭。</span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="closingOrderId !== null" @click="closeDialogOpen = false">取消</Button>
          <Button variant="destructive" :disabled="closingOrderId !== null" @click="confirmCloseOrder">{{ closingOrderId !== null ? "处理中..." : "确认关闭" }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="replenishDialogOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{{ replenishTarget?.paymentProvider === 'MANUAL_QR' ? '确认到账' : '确认补单' }}</DialogTitle>
          <DialogDescription class="grid gap-2">
            <span>确定将订单 {{ replenishTarget?.orderNo }} 按支付成功处理吗？<template v-if="replenishTarget?.paymentProvider === 'MANUAL_QR'">请先核对收款记录：金额应为 {{ replenishTarget?.amount }}，付款备注订单码应为 {{ replenishTarget?.shortCode }}。</template>{{ replenishTarget?.deliveryType === 'MANUAL' || replenishTarget?.deliveryType === 'EXPRESS' ? '确认后订单进「待发货」，你进货后点「去发货」填内容。' : '确认后自动发货。' }}</span>
            <span v-if="replenishTarget?.paymentProvider === 'MANUAL_QR' && !replenishTarget?.awaitingConfirmation" class="font-medium text-destructive">注意：买家还没点「我已付款」。没在微信/支付宝收款记录里看到这笔钱，就不要确认。</span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="replenishingOrderId !== null" @click="replenishDialogOpen = false">取消</Button>
          <Button :disabled="replenishingOrderId !== null" @click="confirmReplenish">{{ replenishingOrderId !== null ? "处理中..." : replenishTarget?.paymentProvider === 'MANUAL_QR' ? (replenishTarget?.deliveryType === 'MANUAL' || replenishTarget?.deliveryType === 'EXPRESS' ? "确认到账" : "确认到账并自动发货") : "确认补单" }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="actionDialogOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{{ actionTitle }}</DialogTitle>
          <DialogDescription>{{ actionDescription }}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" :disabled="actionBusy" @click="actionDialogOpen = false">取消</Button>
          <Button :variant="actionMode === 'CLOSE_PENDING' ? 'default' : 'destructive'" :disabled="actionBusy || actionCount === 0" @click="confirmAction">{{ actionBusy ? "处理中..." : actionConfirmLabel }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { usePageContext } from "vike-vue/usePageContext";
import AdminDataTable, { type AdminTableColumn } from "@/components/admin/AdminDataTable.vue";
import AdminPageHeader from "@/components/admin/AdminPageHeader.vue";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Pagination from "@/components/ui/pagination/Pagination.vue";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BanIcon, RefreshCwIcon, Trash2Icon } from "@lucide/vue";
import { toast } from "vue-sonner";
import { runTelefunc } from "@/lib/telefunc-client";
import { getAdminListCache, setAdminListCache } from "@/lib/admin-list-cache";
import { formatDateInTimezone, useSiteTimezone } from "@/lib/site-timezone";
import { onCloseAdminOrder, onCloseAllPendingAdminOrders, onDeleteAllClosedAdminOrders, onDeleteClosedAdminOrders, onGetAdminOrderDetail, onGetAdminOrders, onRecordManualDelivery, onReplenishAdminOrder, onRetryAutomaticDelivery } from "@/server/order/admin.telefunc";

type Order = Awaited<ReturnType<typeof onGetAdminOrders>>["orders"][number];
const timezone = useSiteTimezone();
type Detail = Awaited<ReturnType<typeof onGetAdminOrderDetail>>;
const deliveryContents = computed(() => detail.value?.deliveries.flatMap((item) => {
  if (!item.contentSnapshot) return [];
  try {
    const parsed: unknown = JSON.parse(item.contentSnapshot);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [item.contentSnapshot];
  } catch {
    return [item.contentSnapshot];
  }
}) ?? []);
const columns: AdminTableColumn<Order>[] = [
  { key: "orderNo", label: "订单" }, { key: "productName", label: "商品" }, { key: "quantity", label: "数量" }, { key: "deliveryType", label: "发货方式" }, { key: "contactValue", label: "联系方式" }, { key: "paymentProviderName", label: "收款渠道" }, { key: "amount", label: "金额" }, { key: "delivery", label: "发货" }, { key: "status", label: "订单状态" }, { key: "createdAt", label: "创建时间" },
];
const cachedOrders = getAdminListCache<{ orders: Order[]; total: number }>("admin-orders");
const orders = ref<Order[]>(cachedOrders?.orders ?? []);
const sortedOrders = computed(() => [...orders.value].sort((a, b) => Number(b.awaitingConfirmation) - Number(a.awaitingConfirmation) || Number(b.awaitingDelivery) - Number(a.awaitingDelivery))); const detail = ref<Detail | null>(null); const detailOpen = ref(false); const loading = ref(false); const delivering = ref(false); const replenishingOrderId = ref<number | null>(null); const replenishDialogOpen = ref(false); const replenishTarget = ref<Order | null>(null); const page = ref(1); const pageSize = ref(10); const total = ref(cachedOrders?.total ?? 0); const deliveryOpen = ref(false); const deliveryTarget = ref<Order | null>(null); const deliveryContent = ref(""); const deliveryFailConfirmOpen = ref(false); const deliveryConfirmOpen = ref(false); const closeDialogOpen = ref(false); const closeTarget = ref<Order | null>(null); const closingOrderId = ref<number | null>(null); const silentRefreshFailures = ref(0); let lastSearchNoticeKey = "";
const selectedIds = ref<string[]>([]); const actionDialogOpen = ref(false); const actionBusy = ref(false); const actionMode = ref<"DELETE_SELECTED" | "DELETE_FILTERED" | "CLOSE_PENDING">("DELETE_SELECTED");
type OrderStatusFilter = "" | Order["status"] | "CANCELLED";
type OrderFilters = { query: string; status: OrderStatusFilter; deliveryStatus: "" | Order["deliveryStatus"]; startDate: string; endDate: string; awaitingConfirmation: boolean; awaitingDelivery: boolean; todo: boolean };
// 首页「确认到账 / 发货」深链 ?todo=1（待确认+待发货）；旧 ?awaiting=1 仍可用。
const searchParams = usePageContext().urlParsed.search;
const filters = reactive<OrderFilters>({ query: "", status: "", deliveryStatus: "", startDate: "", endDate: "", awaitingConfirmation: searchParams.awaiting === "1", awaitingDelivery: searchParams.delivery === "1", todo: searchParams.todo === "1" });
const appliedFilters = ref<OrderFilters>({ ...filters });
// 筛选一变就回到第 1 页，避免停在旧筛选的页码上看不到结果。
watch(filters, () => { page.value = 1; });
function toggleFilter(key: "awaitingConfirmation" | "awaitingDelivery") { filters.todo = false; if (filters.status === "CANCELLED") filters.status = ""; filters[key] = !filters[key]; if (filters[key]) filters[key === "awaitingConfirmation" ? "awaitingDelivery" : "awaitingConfirmation"] = false; resetAndLoad(); }
function toggleCancelledFilter() { filters.todo = false; filters.awaitingConfirmation = false; filters.awaitingDelivery = false; filters.status = filters.status === "CANCELLED" ? "" : "CANCELLED"; resetAndLoad(); }
const isAutoDeliveryTarget = computed(() => deliveryTarget.value?.deliveryType === "CARD_AUTO" || deliveryTarget.value?.deliveryType === "FIXED_CARD");
const dateRange = computed({ get: () => ({ start: filters.startDate, end: filters.endDate }), set: (value: { start: string; end: string }) => { filters.startDate = value.start; filters.endDate = value.end; } });
async function loadOrders(options: { silent?: boolean } = {}) {
  // 静默刷新只用已应用的筛选，用户正在编辑但还没点「查询」的条件不参与刷新。
  const source: OrderFilters = options.silent ? { ...appliedFilters.value } : { ...filters };
  if (!options.silent) loading.value = true;
  try {
    const result = await runTelefunc(() => onGetAdminOrders({ page: page.value, pageSize: pageSize.value, ...(source.query ? { query: source.query } : {}), ...(source.status ? { status: source.status === "CANCELLED" ? "CLOSED" : source.status } : {}), ...(source.deliveryStatus ? { deliveryStatus: source.deliveryStatus } : {}), ...(source.startDate ? { startDate: source.startDate } : {}), ...(source.endDate ? { endDate: source.endDate } : {}), ...(source.awaitingConfirmation ? { awaitingConfirmation: true } : {}), ...(source.awaitingDelivery ? { awaitingDelivery: true } : {}), ...(source.todo ? { todo: true } : {}) }), options.silent ? { notifyError: false } : { errorMessage: "读取订单失败，请稍后重试。" });
    // 服务端不支持按「已取消」筛选：先按已关闭查，再在前端过滤当前页 cancelledAt 非空的。
    orders.value = source.status === "CANCELLED" ? result.orders.filter((row) => row.cancelledAt) : result.orders;
    total.value = result.total;
    if (!source.query && !source.status && !source.awaitingConfirmation && !source.awaitingDelivery && !source.todo) setAdminListCache("admin-orders", { orders: result.orders, total: result.total });
    page.value = result.page;
    if (!options.silent) { selectedIds.value = []; appliedFilters.value = source; }
    silentRefreshFailures.value = 0;
    // A 6-char order-code search can match more than one order (codes are
    // only the orderNo suffix): warn before the merchant confirms payment
    // on the wrong one. Once per distinct query+count, not on silent refresh.
    if (!options.silent && /^[A-Za-z0-9]{6}$/.test(source.query.trim()) && result.total > 1) {
      const noticeKey = `${source.query.trim().toUpperCase()}:${result.total}`;
      if (noticeKey !== lastSearchNoticeKey) {
        lastSearchNoticeKey = noticeKey;
        toast.warning(`订单码「${source.query.trim().toUpperCase()}」搜到 ${result.total} 单，确认到账前请核对金额、商品和下单时间，别确认错单。`);
      }
    }
  } catch {
    if (options.silent) silentRefreshFailures.value += 1;
    /* 非静默失败 runTelefunc 已弹错误提示。 */
  } finally { if (!options.silent) loading.value = false; }
}
const detailCache = new Map<number, { value: Detail; at: number }>();
const detailInFlight = new Map<number, Promise<Detail>>();
function fetchDetail(orderId: number): Promise<Detail> {
  const pending = detailInFlight.get(orderId);
  if (pending) return pending;
  const request = runTelefunc(() => onGetAdminOrderDetail({ orderId }), { errorMessage: "读取订单详情失败，请稍后重试。" })
    .then((value) => { detailCache.set(orderId, { value, at: Date.now() }); return value; })
    .finally(() => detailInFlight.delete(orderId));
  detailInFlight.set(orderId, request);
  return request;
}
function prefetchDetail(orderId: number) {
  const cached = detailCache.get(orderId);
  if (cached && Date.now() - cached.at < 8_000) return;
  void fetchDetail(orderId).catch(() => undefined);
}
async function showDetail(orderId: number) {
  const cached = detailCache.get(orderId);
  if (cached && Date.now() - cached.at < 8_000) {
    detail.value = cached.value;
    detailOpen.value = true;
    // Refresh in background; confirm-arrival revalidates server-side anyway.
    void fetchDetail(orderId).then((value) => { if (detailOpen.value && detail.value?.order.id === orderId) detail.value = value; }).catch(() => undefined);
    return;
  }
  detail.value = await fetchDetail(orderId);
  detailOpen.value = true;
}
function openCloseDialog(order: Order) { if (closingOrderId.value !== null) return; closeTarget.value = order; closeDialogOpen.value = true; }
async function confirmCloseOrder() { const target = closeTarget.value; if (!target || closingOrderId.value !== null) return; closingOrderId.value = target.id; try { await runTelefunc(() => onCloseAdminOrder({ orderId: target.id }), { successMessage: "订单已关闭，已释放预占资源。" }); closeDialogOpen.value = false; closeTarget.value = null; await loadOrders(); if (detail.value?.order.id === target.id) await showDetail(target.id); } catch { /* 失败保留弹窗和目标，可直接重试。 */ } finally { closingOrderId.value = null; } }
function openReplenish(order: Order) { if (replenishingOrderId.value !== null) return; replenishTarget.value = order; replenishDialogOpen.value = true; }
async function confirmReplenish() {
  const target = replenishTarget.value;
  if (!target || replenishingOrderId.value !== null) return;
  replenishingOrderId.value = target.id;
  try {
    const result = await runTelefunc(() => onReplenishAdminOrder({ orderId: target.id }), { notifyError: true });
    // Report by the server outcome: DELIVERY_FAILED / DELIVERY_PENDING mean
    // the money is confirmed but the buyer does NOT have the goods yet.
    const manual = target.deliveryType === "MANUAL" || target.deliveryType === "EXPRESS";
    if (result.outcome === "DELIVERY_FAILED") {
      toast.error("已确认到账，但自动发货失败，买家还没收到东西。请到订单里处理发货（补库存后重试，或改手动发货）。");
    } else if (result.outcome === "DELIVERY_PENDING") {
      toast.warning("已确认到账，自动发货还在处理中，先别重复确认，稍后刷新看发货状态。");
    } else if (target.paymentProvider === "MANUAL_QR") {
      toast.success(manual ? "已确认到账，订单在「待发货」里，进货后点「去发货」。" : "已确认到账，订单已自动发货。");
    } else {
      toast.success("补单成功，订单已按支付成功处理。");
    }
    replenishDialogOpen.value = false;
    replenishTarget.value = null;
    await loadOrders();
    if (detail.value?.order.id === target.id) await showDetail(target.id);
  } catch { /* 失败保留弹窗和 replenishTarget，可直接重试。 */ } finally { replenishingOrderId.value = null; }
}
function openDelivery(order: Order) { if (delivering.value) return; deliveryTarget.value = order; deliveryContent.value = ""; deliveryOpen.value = true; }
function closeDelivery() { deliveryOpen.value = false; deliveryFailConfirmOpen.value = false; deliveryConfirmOpen.value = false; deliveryTarget.value = null; deliveryContent.value = ""; }
const deliveryContentSummary = computed(() => { const text = deliveryContent.value.trim(); return text.length > 300 ? `${text.slice(0, 300)}…（共 ${text.length} 字）` : text; });
function onDeliveryOpenChange(open: boolean) { if (!open && !delivering.value) closeDelivery(); }
function requestCompleteDelivery() {
  if (!deliveryTarget.value || delivering.value) return;
  if (!deliveryContent.value.trim()) { toast.error("先填发货内容，买家付款后要看这个。"); return; }
  deliveryConfirmOpen.value = true;
}
async function confirmCompleteDelivery() {
  if (!deliveryTarget.value || delivering.value) return;
  if (!deliveryContent.value.trim()) { deliveryConfirmOpen.value = false; toast.error("先填发货内容，买家付款后要看这个。"); return; }
  delivering.value = true;
  try {
    await runTelefunc(() => onRecordManualDelivery({ orderId: deliveryTarget.value!.id, content: deliveryContent.value }), { successMessage: "已发货，买家能看到了。" });
    closeDelivery();
    await loadOrders();
  } catch { /* runTelefunc already displayed the error toast; keep dialogs for retry. */ } finally { delivering.value = false; }
}
function requestMarkDeliveryFailed() { if (!deliveryTarget.value || delivering.value) return; if (!deliveryContent.value.trim()) { toast.error("先在框里写失败原因，买家能看到，不能空着。"); return; } deliveryFailConfirmOpen.value = true; }
async function confirmMarkDeliveryFailed() { if (!deliveryTarget.value || delivering.value) return; delivering.value = true; try { await runTelefunc(() => onRecordManualDelivery({ orderId: deliveryTarget.value!.id, content: deliveryContent.value, failed: true }), { successMessage: "已标记发货失败。" }); closeDelivery(); await loadOrders(); } catch { /* 失败保留弹窗和原因，可直接重试。 */ } finally { delivering.value = false; } }
async function retryAutomatic() { if (!deliveryTarget.value || delivering.value) return; await retrySupplierOrAutomatic(deliveryTarget.value.id, "自动发货已完成。", "自动发货尚未完成，请检查订单和卡密库存。"); }
async function retrySupplierOrder(orderId: number) { if (delivering.value) return; await retrySupplierOrAutomatic(orderId, "供应商订单已提交处理。", "供应商订单尚未完成发货，请查看供应商订单详情。"); }
async function retrySupplierOrAutomatic(orderId: number, successMessage: string, errorMessage: string) { if (delivering.value) return; delivering.value = true; try { await runTelefunc(() => onRetryAutomaticDelivery({ orderId }), { successMessage, errorMessage }); closeDelivery(); await loadOrders(); } catch { /* runTelefunc already displayed the error toast. */ } finally { delivering.value = false; } }
function resetAndLoad() { page.value = 1; void loadOrders(); }
function selectableOrder(row: Order) { return row.status === "CLOSED"; }
const actionCount = computed(() => actionMode.value === "DELETE_SELECTED" ? selectedIds.value.length : total.value);
const actionTitle = computed(() => actionMode.value === "DELETE_SELECTED" ? `删除已选的 ${actionCount.value} 个订单？` : actionMode.value === "DELETE_FILTERED" ? `删除筛选出的 ${actionCount.value} 个已关闭订单？` : `关闭筛选出的 ${actionCount.value} 个待支付订单？`);
const actionDescription = computed(() => actionMode.value === "CLOSE_PENDING" ? "只会关闭“待支付”订单并释放库存与优惠码占用，已支付订单不受影响。买家已点「我已付款」、待确认到账的订单不会被批量关闭，会保留等你核对收款；实际关闭数可能少于筛选总数。关闭后可在“已关闭”筛选中批量删除。" : "只会永久删除“已关闭且未支付”的订单，其他状态会自动跳过；删除后不可恢复。");
const actionConfirmLabel = computed(() => actionMode.value === "CLOSE_PENDING" ? "确认关闭" : "确认删除");
function openActionDialog(mode: "DELETE_SELECTED" | "DELETE_FILTERED" | "CLOSE_PENDING") { actionMode.value = mode; actionDialogOpen.value = true; }
function requestBulkDelete() {
  if (!selectedIds.value.length) {
    toast.info("只能删除“已关闭”的订单。请先勾选已关闭订单，或筛选“已关闭”后使用“删除全部已关闭”。");
    return;
  }
  openActionDialog("DELETE_SELECTED");
}
function appliedFilterInput() {
  const applied = appliedFilters.value;
  return {
    ...(applied.query ? { query: applied.query } : {}),
    ...(applied.deliveryStatus ? { deliveryStatus: applied.deliveryStatus } : {}),
    ...(applied.startDate ? { startDate: applied.startDate } : {}),
    ...(applied.endDate ? { endDate: applied.endDate } : {}),
  };
}
async function deleteSelectedOrders() {
  const orderIds = selectedIds.value.map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (!orderIds.length) return;
  actionBusy.value = true;
  try {
    const result = await runTelefunc(() => onDeleteClosedAdminOrders({ orderIds }), { errorMessage: "删除订单失败，请稍后重试。" });
    actionDialogOpen.value = false;
    if (result.deleted > 0) toast.success(result.skipped > 0 ? `已删除 ${result.deleted} 个已关闭订单，跳过 ${result.skipped} 个不符合条件的订单。` : `已删除 ${result.deleted} 个已关闭订单。`);
    else toast.error("没有可删除的已关闭订单。");
    await loadOrders();
  } catch { /* runTelefunc already displayed the error toast. */ } finally { actionBusy.value = false; }
}
async function deleteFilteredOrders() {
  actionBusy.value = true;
  try {
    const result = await runTelefunc(() => onDeleteAllClosedAdminOrders(appliedFilterInput()), { errorMessage: "删除订单失败，请稍后重试。" });
    actionDialogOpen.value = false;
    if (result.deleted > 0) toast.success(result.hasMore ? `已删除 ${result.deleted} 个已关闭订单；还有超过 2000 个没删完，再点一次「删除全部已关闭」继续。` : `已删除 ${result.deleted} 个已关闭订单。`);
    else toast.error("没有可删除的已关闭订单。");
    await loadOrders();
  } catch { /* runTelefunc already displayed the error toast. */ } finally { actionBusy.value = false; }
}
async function closePendingOrders() {
  actionBusy.value = true;
  try {
    const result = await runTelefunc(() => onCloseAllPendingAdminOrders(appliedFilterInput()), { errorMessage: "关闭订单失败，请稍后重试。" });
    actionDialogOpen.value = false;
    if (result.closed > 0) toast.success(result.scanned >= 50 ? `已关闭 ${result.closed} 个待支付订单；仍有剩余，可再次点击继续（待确认到账的不会被关）。` : `已关闭 ${result.closed} 个待支付订单（待确认到账的没关）。`);
    else toast.info("没有可批量关闭的待支付订单；待确认到账的订单不会被批量关闭，请逐单核对收款。");
    await loadOrders();
  } catch { /* runTelefunc already displayed the error toast. */ } finally { actionBusy.value = false; }
}
async function confirmAction() { if (actionMode.value === "DELETE_SELECTED") await deleteSelectedOrders(); else if (actionMode.value === "DELETE_FILTERED") await deleteFilteredOrders(); else await closePendingOrders(); }
function resetFilters() { Object.assign(filters, { query: "", status: "", deliveryStatus: "", startDate: "", endDate: "", awaitingConfirmation: false, awaitingDelivery: false, todo: false }); resetAndLoad(); }
function changePage(value: number) { page.value = value; void loadOrders(); }
function changePageSize(value: number) { pageSize.value = value; page.value = 1; void loadOrders(); }

function formatDate(value: Date | string | number) { return formatDateInTimezone(value, timezone.value); }
function paymentLabel(value: Order["paymentStatus"]) { return { UNPAID: "待支付", PAID: "已支付", FAILED: "支付失败" }[value]; }
function statusLabel(value: Order["status"]) { return { PENDING: "待支付", PAID: "已支付", DELIVERED: "已完成", CLOSED: "已关闭", FAILED: "发货失败" }[value]; }
function statusVariant(value: Order["status"]): "default" | "secondary" | "destructive" | "outline" { return value === "FAILED" ? "destructive" : value === "CLOSED" ? "outline" : value === "PENDING" ? "secondary" : "default"; }
function deliveryLabel(value: Order["deliveryStatus"]) { return { NOT_DELIVERED: "待发货", DELIVERING: "发货中", DELIVERED: "已发货", FAILED: "发货失败" }[value]; }
function verifyStatusLabel(value: string) { return ({ PENDING: "待确认", VERIFIED: "已验证", FAILED: "验证失败" } as Record<string, string>)[value] ?? value; }
function paymentChannelLabel(value: string) { return ({ web: "网页/H5", wap: "H5", face_to_face: "当面付", alipay: "支付宝", wxpay: "微信", qqpay: "QQ 钱包" } as Record<string, string>)[value] ?? value; }
function deliveryTypeLabel(value: unknown) {
  return { CARD_AUTO: "自动卡密", FIXED_CARD: "固定内容", MANUAL: "手动发货", EXPRESS: "快递发货", SUPPLIER: "供应商履约" }[value as Order["deliveryType"]] ?? "-";
}
let autoRefreshTimer: ReturnType<typeof setInterval> | undefined;
function anyDialogOpen() { return detailOpen.value || deliveryOpen.value || deliveryFailConfirmOpen.value || deliveryConfirmOpen.value || closeDialogOpen.value || replenishDialogOpen.value || actionDialogOpen.value; }
onMounted(() => {
  void loadOrders();
  // New orders / claimed-paid show up on their own; silent = no spinner flicker,
  // and never refresh under an open dialog (e.g. while typing delivery content).
  autoRefreshTimer = setInterval(() => {
    if (document.visibilityState === "hidden" || loading.value || anyDialogOpen()) return;
    void loadOrders({ silent: true });
  }, 10000);
});
onBeforeUnmount(() => { if (autoRefreshTimer) clearInterval(autoRefreshTimer); });
</script>
