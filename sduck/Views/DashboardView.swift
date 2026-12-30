//
//  ContentView.swift
//  sduck
//
//  Created by Po Yu Chen on 2025/9/27.
//

import SwiftUI
import SwiftData

struct DashboardView: View {
    @Environment(\.modelContext) private var modelContext
    @EnvironmentObject private var container: DIContainer
    @StateObject private var viewModel: DashboardViewModel
    @State private var showingTransactionSheet = false
    @State private var selectedAsset: PortfolioAsset?
    
    init() {
        self._viewModel = StateObject(wrappedValue: DashboardViewModel(marketDataService: DIContainer.shared.marketDataService))
    }
    
    var body: some View {
        NavigationStack {
            ZStack {
                if viewModel.hasAssets {
                    portfolioContent
                } else {
                    emptyStateView
                }
                
                // Floating Action Button
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        FloatingActionButton {
                            showingTransactionSheet = true
                        }
                        .padding(.trailing, 20)
                        .padding(.bottom, 20)
                    }
                }
            }
            .navigationTitle("Portfolio")
            .searchable(text: $viewModel.searchText, prompt: "Search assets...")
            .refreshable {
                await viewModel.refreshData()
            }
            .onAppear {
                viewModel.setModelContext(modelContext)
            }
            .sheet(isPresented: $showingTransactionSheet) {
                if let asset = selectedAsset {
                    TransactionEntrySheet(asset: asset, modelContext: modelContext)
                }
            }
            .alert("Error", isPresented: Binding<Bool>(
                get: { viewModel.errorMessage != nil },
                set: { _ in viewModel.clearError() }
            )) {
                Button("OK") {
                    viewModel.clearError()
                }
            } message: {
                Text(viewModel.errorMessage ?? "")
            }
        }
    }
    
    private var portfolioContent: some View {
        ScrollView {
            LazyVStack(spacing: 20) {
                // Portfolio Summary Card
                PortfolioSummaryCard(
                    totalValue: viewModel.totalValue,
                    dailyChange: viewModel.dailyChange,
                    totalReturn: viewModel.totalReturn,
                    totalGainLoss: viewModel.totalGainLoss,
                    totalGainLossPercent: viewModel.totalGainLossPercent
                )
                .padding(.horizontal)
                
                // Holdings List
                LazyVStack(spacing: 12) {
                    ForEach(Array(viewModel.assets.enumerated()), id: \.element.id) { index, asset in
                        AssetRowView(
                            asset: asset,
                            totalPortfolioValue: viewModel.totalValue
                        )
                        .transition(.asymmetric(
                            insertion: .opacity.combined(with: .move(edge: .trailing)),
                            removal: .opacity.combined(with: .move(edge: .leading))
                        ))
                        .animation(
                            .spring(response: 0.6, dampingFraction: 0.8)
                            .delay(Double(index) * 0.05),
                            value: viewModel.assets
                        )
                        .contextMenu {
                            AssetContextMenu(asset: asset, viewModel: viewModel)
                        }
                    }
                }
                .padding(.horizontal)
            }
            .padding(.bottom, 100) // Space for FAB
        }
    }
    
    private var emptyStateView: some View {
        VStack(spacing: 20) {
            Image(systemName: "chart.line.uptrend.xyaxis")
                .font(.system(size: 60))
                .foregroundColor(.secondary)
            
            Text("Start Building Your Portfolio")
                .font(.title2)
                .fontWeight(.semibold)
            
            Text("Add your first investment to begin tracking your portfolio performance")
                .font(.body)
                .foregroundColor(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal)
            
            Button("Add First Asset") {
                showingTransactionSheet = true
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        }
    }
}

// MARK: - Portfolio Summary Card
struct PortfolioSummaryCard: View {
    let totalValue: Double
    let dailyChange: Double
    let totalReturn: Double
    let totalGainLoss: Double
    let totalGainLossPercent: Double
    
    private var gainLossColor: Color {
        totalGainLoss >= 0 ? .green : .red
    }
    
    private var dailyChangeColor: Color {
        dailyChange >= 0 ? .green : .red
    }
    
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Total Value
            VStack(alignment: .leading, spacing: 4) {
                Text("Total Value")
                    .font(.subheadline)
                    .foregroundColor(.secondary)
                
                Text(totalValue.formatted(.currency(code: "USD")))
                    .font(.largeTitle)
                    .fontWeight(.bold)
                    .contentTransition(.numericText())
            }
            
            HStack {
                // Daily Change
                VStack(alignment: .leading, spacing: 4) {
                    Text("Today")
                        .font(.caption)
                        .foregroundColor(.secondary)
                    
                    HStack(spacing: 4) {
                        Image(systemName: dailyChange >= 0 ? "arrow.up.right" : "arrow.down.right")
                            .font(.caption)
                        Text(dailyChange.formatted(.currency(code: "USD")))
                            .font(.subheadline)
                            .fontWeight(.medium)
                    }
                    .foregroundColor(dailyChangeColor)
                }
                
                Spacer()
                
                // Total Return
                VStack(alignment: .trailing, spacing: 4) {
                    Text("Total Return")
                        .font(.caption)
                        .foregroundColor(.secondary)
                    
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(totalGainLoss.formatted(.currency(code: "USD")))
                            .font(.subheadline)
                            .fontWeight(.medium)
                            .foregroundColor(gainLossColor)
                        
                        Text(totalGainLossPercent.formatted(.percent))
                            .font(.caption)
                            .foregroundColor(gainLossColor)
                    }
                }
            }
        }
        .padding(20)
        .background(Color.white)
        .cornerRadius(16)
        .shadow(color: .black.opacity(0.1), radius: 10, x: 0, y: 5)
    }
}

// MARK: - Asset Row View
struct AssetRowView: View {
    let asset: PortfolioAsset
    let totalPortfolioValue: Double
    
    private var allocationPercentage: Double {
        totalPortfolioValue > 0 ? (asset.currentValue / totalPortfolioValue) * 100 : 0
    }
    
    private var gainLossColor: Color {
        asset.unrealizedGainLoss >= 0 ? .green : .red
    }
    
    var body: some View {
        HStack(spacing: 12) {
            // Asset Icon Placeholder
            Circle()
                .fill(Color.blue.gradient)
                .frame(width: 40, height: 40)
                .overlay {
                    Text(asset.tickerSymbol.prefix(2))
                        .font(.caption)
                        .fontWeight(.semibold)
                        .foregroundColor(.white)
                }
            
            // Asset Info
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(asset.tickerSymbol)
                        .font(.headline)
                        .fontWeight(.semibold)
                    
                    Spacer()
                    
                    Text(asset.currentValue.formatted(.currency(code: "USD")))
                        .font(.headline)
                        .fontWeight(.medium)
                }
                
                HStack {
                    Text(asset.assetName)
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                    
                    Spacer()
                    
                    VStack(alignment: .trailing, spacing: 2) {
                        HStack(spacing: 4) {
                            Image(systemName: asset.unrealizedGainLoss >= 0 ? "arrow.up.right" : "arrow.down.right")
                                .font(.caption2)
                            let gainLossPercentage = asset.totalQuantity > 0 && asset.averageCost > 0
                                ? (asset.unrealizedGainLoss / (asset.totalQuantity * asset.averageCost)) * 100
                                : 0.0
                            Text(gainLossPercentage.formatted(.percent.precision(.fractionLength(2))))
                                .font(.subheadline)
                                .fontWeight(.medium)
                        }
                        .foregroundColor(gainLossColor)
                        
                        Text("\(allocationPercentage.formatted(.number.precision(.fractionLength(1))))%")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                }
                
                // Quantity and Price Info
                HStack {
                    Text("\(asset.totalQuantity.formatted(.number.precision(.fractionLength(2)))) shares")
                        .font(.caption)
                        .foregroundColor(.secondary)
                    
                    Spacer()
                    
                    Text("@ \(asset.averageCost.formatted(.currency(code: "USD")))")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
            }
        }
        .padding(16)
        .background(Color.white)
        .cornerRadius(12)
        .shadow(color: .black.opacity(0.05), radius: 5, x: 0, y: 2)
    }
}

// MARK: - Context Menu
struct AssetContextMenu: View {
    let asset: PortfolioAsset
    let viewModel: DashboardViewModel
    
    var body: some View {
        Button("Add Transaction") {
            // TODO: Open transaction sheet for this specific asset
        }
        
        Button("View Details") {
            // TODO: Navigate to asset detail view
        }
        
        Divider()
        
        Button("Remove Asset", role: .destructive) {
            viewModel.removeAsset(asset)
        }
    }
}

// MARK: - Floating Action Button
struct FloatingActionButton: View {
    let action: () -> Void
    
    var body: some View {
        Button(action: action) {
            Image(systemName: "plus")
                .font(.title2)
                .fontWeight(.semibold)
                .foregroundColor(.white)
                .frame(width: 56, height: 56)
                .background(Color.blue.gradient)
                .clipShape(Circle())
                .shadow(color: .blue.opacity(0.3), radius: 10, x: 0, y: 5)
        }
        .scaleEffect(1.0)
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: true)
    }
}

#Preview {
    DashboardView()
        .modelContainer(for: [
            PortfolioAsset.self,
            Transaction.self,
            PortfolioSnapshot.self,
            PriceSnapshot.self,
            UserTag.self,
            AppSettings.self
        ], inMemory: true)
        .environmentObject(DIContainer.shared)
}
