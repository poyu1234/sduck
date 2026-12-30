import SwiftUI
import SwiftData

struct PortfolioView: View {
    @Environment(\.modelContext) private var modelContext
    @Query private var assets: [PortfolioAsset]
    @State private var showingAddAsset = false

    var body: some View {
        NavigationView {
            List {
                ForEach(assets) { asset in
                    NavigationLink(destination: PortfolioDetailView(viewModel: PortfolioDetailViewModel(modelContext: modelContext, asset: asset))) {
                        PortfolioRow(asset: asset)
                    }
                }
                .onDelete(perform: deleteAssets)
            }
            .navigationTitle("Portfolio")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button(action: {
                        showingAddAsset = true
                    }) {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showingAddAsset) {
                AddAssetView(viewModel: AddAssetViewModel(modelContext: modelContext))
            }
        }
    }

    private func deleteAssets(offsets: IndexSet) {
        withAnimation {
            for index in offsets {
                modelContext.delete(assets[index])
            }
        }
    }
}

struct PortfolioRow: View {
    let asset: PortfolioAsset

    var body: some View {
        HStack {
            VStack(alignment: .leading) {
                Text(asset.assetName)
                    .font(.headline)
                Text(asset.tickerSymbol)
                    .font(.subheadline)
            }
            Spacer()
            VStack(alignment: .trailing) {
                Text("\(asset.currentValue, specifier: "%.2f")")
                Text("\(asset.unrealizedGainLoss, specifier: "%.2f")")
                    .foregroundColor(asset.unrealizedGainLoss >= 0 ? .green : .red)
            }
        }
    }
}
