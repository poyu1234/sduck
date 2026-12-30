import SwiftUI
import SwiftData

struct PortfolioDetailView: View {
    @StateObject var viewModel: PortfolioDetailViewModel
    @Environment(\.modelContext) private var modelContext
    @State private var showingAddTransaction = false
    
    var body: some View {
        VStack {
            LineChartView(data: viewModel.asset.priceHistory.map { $0.closePrice })
                .frame(height: 200)
            
            AssetSummaryView(asset: viewModel.asset)
            
            TransactionListView(transactions: viewModel.asset.transactions)
        }
        .navigationTitle(viewModel.asset.assetName)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button(action: {
                    showingAddTransaction = true
                }) {
                    Image(systemName: "plus")
                }
            }
        }
        .sheet(isPresented: $showingAddTransaction) {
            TransactionEntrySheet(asset: viewModel.asset, modelContext: modelContext)
        }
    }
}

struct AssetSummaryView: View {
    let asset: PortfolioAsset
    
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Current Value: \(asset.currentValue, specifier: "%.2f")")
            Text("Total Quantity: \(asset.totalQuantity, specifier: "%.2f")")
            Text("Average Cost: \(asset.averageCost, specifier: "%.2f")")
            Text("Unrealized Gain/Loss: \(asset.unrealizedGainLoss, specifier: "%.2f")")
        }
        .padding()
    }
}

struct TransactionListView: View {
    let transactions: [Transaction]
    
    var body: some View {
        List {
            ForEach(transactions) { transaction in
                TransactionRow(transaction: transaction)
            }
        }
    }
}
